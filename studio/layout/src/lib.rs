use std::ffi::c_void;
use taffy::prelude::*;

#[repr(C)]
#[derive(Copy, Clone, Default)]
pub struct Bounds {
    x: f32,
    y: f32,
    w: f32,
    h: f32,
}
impl Bounds {
    fn intersects(self, r: Self) -> bool {
        self.x < r.x + r.w && r.x < self.x + self.w && self.y < r.y + r.h && r.y < self.y + self.h
    }
    fn union(self, r: Self) -> Self {
        let x = self.x.min(r.x);
        let y = self.y.min(r.y);
        Self {
            x,
            y,
            w: (self.x + self.w).max(r.x + r.w) - x,
            h: (self.y + self.h).max(r.y + r.h) - y,
        }
    }
}

enum Index {
    Bucket(Bounds, Vec<(i32, Bounds)>),
    Branch(Bounds, Box<Index>, Box<Index>),
}
impl Index {
    fn build(items: &mut [(i32, Bounds)]) -> Self {
        let bounds = items
            .iter()
            .map(|i| i.1)
            .reduce(Bounds::union)
            .unwrap_or_default();
        if items.len() <= 12 {
            return Self::Bucket(bounds, items.to_vec());
        }
        let mid = items.len() / 2;
        let center = |r: Bounds| {
            if bounds.w > bounds.h {
                r.x + r.w / 2.0
            } else {
                r.y + r.h / 2.0
            }
        };
        items.select_nth_unstable_by(mid, |a, b| center(a.1).total_cmp(&center(b.1)));
        let (a, b) = items.split_at_mut(mid);
        Self::Branch(bounds, Box::new(Self::build(a)), Box::new(Self::build(b)))
    }
    fn query(&self, rect: Bounds, result: &mut impl FnMut(i32)) {
        match self {
            Self::Bucket(b, items) if b.intersects(rect) => {
                for (i, r) in items {
                    if r.intersects(rect) {
                        result(*i);
                    }
                }
            }
            Self::Branch(b, a, c) if b.intersects(rect) => {
                a.query(rect, result);
                c.query(rect, result);
            }
            _ => {}
        }
    }
}
#[repr(C)]
#[derive(Clone, Copy)]
pub struct Dim {
    kind: i32,
    value: f32,
}
#[repr(C)]
pub struct Input {
    parent: i32,
    axis: i32,
    align: i32,
    justify: i32,
    width: Dim,
    height: Dim,
    gap: f32,
    padding: f32,
    minimum: f32,
    inset_x: f32,
    inset_y: f32,
    spacer: i32,
    measure: i32,
    divider: i32,
}
type Measure = extern "C" fn(*mut c_void, i32, f32, *mut f32, *mut f32);
fn alignment(key: i32) -> AlignItems {
    match key {
        0 => AlignItems::START,
        1 => AlignItems::CENTER,
        2 => AlignItems::END,
        _ => AlignItems::STRETCH,
    }
}
fn style(input: &Input, parent: i32) -> Style {
    let size = |d: Dim| match d.kind {
        1 => length(d.value),
        2 => percent(d.value),
        3 if parent < 0 || parent == 2 => percent(1.0),
        _ => auto(),
    };
    let main = if parent == 0 {
        input.width
    } else {
        input.height
    };
    let cross = if parent == 0 {
        input.height
    } else {
        input.width
    };
    let flex = parent == 0 || parent == 1;
    let grow = flex && (main.kind == 3 || input.spacer != 0);
    let mut s = Style {
        display: if input.axis == 2 {
            Display::Grid
        } else {
            Display::Flex
        },
        flex_direction: if input.axis == 1 {
            FlexDirection::Column
        } else {
            FlexDirection::Row
        },
        flex_grow: if grow { 1.0 } else { 0.0 },
        flex_basis: if grow { length(0.0) } else { auto() },
        flex_shrink: if main.kind == 1 || main.kind == 4 {
            0.0
        } else {
            1.0
        },
        size: Size {
            width: size(input.width),
            height: size(input.height),
        },
        gap: Size {
            width: length(input.gap),
            height: length(input.gap),
        },
        padding: Rect {
            left: length(input.padding),
            right: length(input.padding),
            top: length(input.padding),
            bottom: length(input.padding),
        },
        margin: Rect {
            left: length(input.inset_x),
            right: length(input.inset_x),
            top: length(input.inset_y),
            bottom: length(input.inset_y),
        },
        align_items: alignment(input.align),
        justify_content: match input.justify {
            1 => JustifyContent::CENTER,
            2 => JustifyContent::END,
            4 => JustifyContent::SPACE_BETWEEN,
            _ => JustifyContent::START,
        },
        ..Style::default()
    };
    if input.axis == 2 {
        s.justify_items = alignment(input.justify);
    }
    if parent == 2 {
        s.grid_row = line(1);
        s.grid_column = line(1);
    }
    if flex && (cross.kind == 3 || input.divider != 0) {
        s.align_self = Some(AlignSelf::STRETCH);
    }
    if flex && cross.kind == 4 {
        s.align_self = Some(AlignSelf::START);
    }
    if input.spacer != 0 || grow {
        s.min_size = Size {
            width: length(input.minimum),
            height: length(input.minimum),
        };
    }
    s
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn loom_layout(
    inputs: *const Input,
    count: i32,
    width: f32,
    height: f32,
    ctx: *mut c_void,
    measure: Measure,
    output: *mut Bounds,
) -> *mut c_void {
    if count <= 0 || inputs.is_null() || output.is_null() {
        return std::ptr::null_mut();
    }
    let inputs = unsafe { std::slice::from_raw_parts(inputs, count as usize) };
    let out = unsafe { std::slice::from_raw_parts_mut(output, count as usize) };
    let mut tree = TaffyTree::<i32>::with_capacity(inputs.len());
    tree.disable_rounding();
    let mut nodes = Vec::with_capacity(inputs.len());
    let mut children = vec![Vec::new(); inputs.len()];
    for (i, n) in inputs.iter().enumerate() {
        if (i == 0 && n.parent != -1) || (i > 0 && (n.parent < 0 || n.parent as usize >= i)) {
            return std::ptr::null_mut();
        }
        let parent = usize::try_from(n.parent).ok();
        let s = style(n, parent.map_or(-1, |p| inputs[p].axis));
        let id = if n.measure != 0 {
            tree.new_leaf_with_context(s, i as i32)
        } else {
            tree.new_leaf(s)
        }
        .unwrap();
        nodes.push(id);
        if let Some(p) = parent {
            children[p].push(id);
        }
    }
    for (i, kids) in children.iter().enumerate() {
        if !kids.is_empty() {
            tree.set_children(nodes[i], kids).unwrap();
        }
    }
    let available = Size {
        width: AvailableSpace::Definite(width),
        height: AvailableSpace::Definite(height),
    };
    let result =
        tree.compute_layout_with_measure(nodes[0], available, |inputs, _, index, style| {
            taffy::compute_leaf_layout(
                inputs,
                style,
                |_, _| 0.0,
                |known, available| {
                    let mut w = 0.0;
                    let mut h = 0.0;
                    if let Some(i) = index {
                        let constraint = known.width.unwrap_or(match available.width {
                            AvailableSpace::Definite(v) => v,
                            AvailableSpace::MinContent => 1.0,
                            AvailableSpace::MaxContent => f32::INFINITY,
                        });
                        measure(ctx, *i, constraint, &mut w, &mut h);
                    }
                    Size {
                        width: known.width.unwrap_or(w),
                        height: known.height.unwrap_or(h),
                    }
                },
            )
        });
    if result.is_err() {
        return std::ptr::null_mut();
    }
    for (i, id) in nodes.iter().enumerate() {
        let layout = tree.layout(*id).unwrap();
        let p = usize::try_from(inputs[i].parent)
            .ok()
            .map_or(Bounds::default(), |p| out[p]);
        out[i] = Bounds {
            x: p.x + layout.location.x,
            y: p.y + layout.location.y,
            w: layout.size.width,
            h: layout.size.height,
        };
    }
    build_index(out)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn loom_index(rects: *const Bounds, count: i32) -> *mut c_void {
    if rects.is_null() || count <= 0 {
        return std::ptr::null_mut();
    }
    build_index(unsafe { std::slice::from_raw_parts(rects, count as usize) })
}

fn build_index(rects: &[Bounds]) -> *mut c_void {
    let mut items = rects
        .iter()
        .enumerate()
        .map(|(i, r)| (i as i32, *r))
        .collect::<Vec<_>>();
    Box::into_raw(Box::new(Index::build(&mut items))).cast()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn loom_visible(
    index: *const c_void,
    rect: Bounds,
    output: *mut i32,
    capacity: i32,
) -> i32 {
    if index.is_null() || output.is_null() || capacity <= 0 {
        return 0;
    }
    let output = unsafe { std::slice::from_raw_parts_mut(output, capacity as usize) };
    let index = unsafe { &*index.cast::<Index>() };
    let mut count = 0;
    index.query(rect, &mut |i| {
        if count < output.len() {
            output[count] = i;
            count += 1;
        }
    });
    output[..count].sort_unstable();
    count as i32
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn loom_free(index: *mut c_void) {
    if !index.is_null() {
        drop(unsafe { Box::from_raw(index.cast::<Index>()) });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn viewport_matches_brute_force_and_scales() {
        let mut items = (0..50_000)
            .map(|i| {
                (
                    i,
                    Bounds {
                        x: (i % 500) as f32 * 40.0,
                        y: (i / 500) as f32 * 40.0,
                        w: 30.0,
                        h: 30.0,
                    },
                )
            })
            .collect::<Vec<_>>();
        let index = Index::build(&mut items);
        let mut times = Vec::new();
        for i in 0..300 {
            let r = Bounds {
                x: i as f32 * 17.0,
                y: i as f32 * 7.0,
                w: 800.0,
                h: 600.0,
            };
            let mut hits = Vec::new();
            let start = std::time::Instant::now();
            index.query(r, &mut |id| hits.push(id));
            hits.sort_unstable();
            times.push(start.elapsed());
            let mut expected = items
                .iter()
                .filter(|x| x.1.intersects(r))
                .map(|x| x.0)
                .collect::<Vec<_>>();
            expected.sort_unstable();
            assert_eq!(hits, expected);
            assert!(hits.len() <= 336);
        }
        times.sort();
        println!(
            "50,000 layers, 300 viewport queries, p95 query + paint-order sort: {:?}",
            times[285]
        );
    }
}
