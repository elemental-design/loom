//! A portable editor for a rendered Loom composition. Paths refer to the input snapshot.
use egui::{Color32, Frame, RichText, Stroke, Ui, pos2, vec2};
use egui_snarl::{
    InPin, InPinId, NodeId, OutPin, OutPinId, Snarl,
    ui::{PinInfo, SnarlStyle, SnarlViewer, SnarlWidget},
};
use petgraph::{
    Direction,
    algo::has_path_connecting,
    graph::{DiGraph, NodeIndex},
};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
pub struct Document {
    title: String,
    component: String,
    #[serde(default)]
    focus: String,
    scene: Layer,
}

#[derive(Deserialize)]
struct Layer {
    #[serde(rename = "type")]
    kind: String,
    owner: String,
    display: Option<String>,
    #[serde(rename = "insertionAnchor")]
    anchor: Option<String>,
    #[serde(rename = "instanceOwner")]
    instance_owner: Option<String>,
    #[serde(default)]
    props: serde_json::Value,
    #[serde(default)]
    children: Vec<Layer>,
}

struct Card {
    path: String,
    layer: Layer,
    children: Vec<NodeIndex>,
}

impl Card {
    fn title(&self) -> &str {
        self.layer.display.as_deref().unwrap_or(&self.layer.kind)
    }
    fn detail(&self) -> Option<String> {
        let p = &self.layer.props;
        for key in ["content", "label", "src", "name", "background"] {
            if let Some(s) = p[key].as_str().filter(|s| !s.is_empty()) {
                return Some(s.to_owned());
            }
        }
        Some(format!("{} × {}", p.get("width")?, p.get("height")?).replace('"', ""))
    }
    fn accepts_flex_children(&self) -> bool {
        matches!(self.layer.kind.as_str(), "VStack" | "HStack" | "Pressable")
            && !self
                .layer
                .display
                .as_deref()
                .is_some_and(|name| name.trim_start_matches("Loom") == "Rectangle")
    }

    fn accent(&self) -> Color32 {
        match self.layer.kind.as_str() {
            "Text" => Color32::from_rgb(236, 178, 118),
            "Pressable" => Color32::from_rgb(222, 151, 194),
            "Image" | "Icon" => Color32::from_rgb(112, 203, 187),
            _ => Color32::from_rgb(168, 166, 246),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Command {
    Inspect {
        path: String,
    },
    Move {
        source: String,
        parent: String,
    },
    Reorder {
        parent: String,
        from: usize,
        to: usize,
    },
}

const SIBLINGS_PER_PAGE: usize = 6;

struct BranchLocation {
    focus: NodeIndex,
    query: String,
    page: usize,
    show_all: bool,
}

pub struct GraphEditor {
    title: String,
    component: String,
    graph: DiGraph<Card, ()>,
    focus: NodeIndex,
    board: Snarl<NodeIndex>,
    query: String,
    matches: Vec<NodeIndex>,
    ancestors: Vec<BranchLocation>,
    page: usize,
    show_all: bool,
    generation: usize,
    fit_on_open: bool,
    message: String,
    editable: bool,
}

impl GraphEditor {
    pub fn from_json(source: &str, editable: bool) -> Result<Self, String> {
        let doc: Document = serde_json::from_str(source).map_err(|e| e.to_string())?;
        let mut graph = DiGraph::new();
        fn add(graph: &mut DiGraph<Card, ()>, mut layer: Layer, path: String) -> NodeIndex {
            let children = std::mem::take(&mut layer.children);
            let parent = graph.add_node(Card {
                layer,
                children: Vec::with_capacity(children.len()),
                path: path.clone(),
            });
            for (i, child) in children.into_iter().enumerate() {
                let to = add(graph, child, format!("{path}.{i}"));
                graph.add_edge(parent, to, ());
                graph[parent].children.push(to);
            }
            parent
        }
        let root = add(&mut graph, doc.scene, "0".into());
        let focus = graph
            .node_indices()
            .find(|&n| graph[n].path == doc.focus)
            .unwrap_or(root);
        let mut editor = Self {
            graph,
            focus,
            component: doc.component,
            title: doc.title,
            board: Snarl::new(),
            query: String::new(),
            matches: Vec::new(),
            ancestors: Vec::new(),
            page: 0,
            show_all: false,
            generation: 0,
            fit_on_open: true,
            message: String::new(),
            editable,
        };
        editor.filter_children();
        Ok(editor)
    }

    fn filter_children(&mut self) {
        self.update_matches(0);
    }

    fn update_matches(&mut self, page: usize) {
        let query = self.query.trim().to_lowercase();
        self.matches.clear();
        let mut subtree = Vec::new();
        for &child in &self.graph[self.focus].children {
            if !query.is_empty() {
                subtree.clear();
                subtree.push(child);
                let mut found = false;
                while let Some(id) = subtree.pop() {
                    let card = &self.graph[id];
                    if [card.title(), &card.layer.kind, &card.path]
                        .iter()
                        .any(|v| v.to_lowercase().contains(&query))
                        || card
                            .detail()
                            .is_some_and(|v| v.to_lowercase().contains(&query))
                    {
                        found = true;
                        break;
                    }
                    subtree.extend_from_slice(&card.children);
                }
                if !found {
                    continue;
                }
            }
            self.matches.push(child);
        }
        self.page = page.min(self.matches.len().saturating_sub(1) / SIBLINGS_PER_PAGE);
        self.arrange();
    }

    fn arrange(&mut self) {
        self.board = Snarl::new();
        self.generation += 1;
        self.fit_on_open = true;
        let children = if self.show_all {
            &self.matches[..]
        } else {
            let start = self.page * SIBLINGS_PER_PAGE;
            &self.matches[start..(start + SIBLINGS_PER_PAGE).min(self.matches.len())]
        };
        let root = self.board.insert_node(pos2(-236.0, -48.0), self.focus);
        for (i, child) in children.iter().enumerate() {
            let y = -48.0 + (i as f32 - (children.len() as f32 - 1.0) / 2.0) * 168.0;
            let target = self.board.insert_node(pos2(60.0, y), *child);
            self.board.connect(
                OutPinId {
                    node: root,
                    output: 0,
                },
                InPinId {
                    node: target,
                    input: 0,
                },
            );
        }
    }

    fn navigate(&mut self, focus: NodeIndex) {
        if focus == self.focus {
            return;
        }
        let mut page = 0;
        if let Some(index) = self
            .ancestors
            .iter()
            .position(|location| location.focus == focus)
        {
            let location = self.ancestors.remove(index);
            self.ancestors.truncate(index);
            self.query = location.query;
            self.show_all = location.show_all;
            page = location.page;
        } else {
            // A snapshot can initially open deep in the tree. Only record downward navigation.
            if self.graph.find_edge(self.focus, focus).is_some() {
                self.ancestors.push(BranchLocation {
                    focus: self.focus,
                    query: std::mem::take(&mut self.query),
                    page: self.page,
                    show_all: self.show_all,
                });
            } else {
                self.ancestors.clear();
                self.query.clear();
            }
            self.show_all = false;
        }
        self.focus = focus;
        self.message.clear();
        self.update_matches(page);
    }

    fn move_to(&self, source: NodeIndex, parent: NodeIndex) -> Result<Command, &'static str> {
        let child = &self.graph[source];
        let target = &self.graph[parent];
        if !self.editable {
            return Err("Open this composition in Studio to rewire it.");
        }
        if child.layer.anchor.is_none()
            || child
                .layer
                .instance_owner
                .as_ref()
                .unwrap_or(&child.layer.owner)
                != &self.component
            || target.layer.owner != self.component
            || self
                .graph
                .neighbors_directed(source, Direction::Incoming)
                .next()
                .is_none_or(|old| self.graph[old].layer.owner != self.component)
        {
            return Err("Choose a direct child of this component.");
        }
        if !target.accepts_flex_children() {
            return Err("Connect to a flex container.");
        }
        if self.graph.find_edge(parent, source).is_some() {
            return Err("This layer already belongs to that parent.");
        }
        if has_path_connecting(&self.graph, source, parent, None) {
            return Err("A layer cannot contain its ancestor.");
        }
        Ok(Command::Move {
            source: child.path.clone(),
            parent: target.path.clone(),
        })
    }

    pub fn show(&mut self, ui: &mut Ui) -> Option<Command> {
        let visuals = ui.visuals_mut();
        visuals.selection.bg_fill = Color32::from_rgb(67, 65, 102);
        visuals.selection.stroke = Stroke::new(1.0, Color32::from_rgb(216, 211, 255));
        let mut command = None;
        let mut focus = None;
        Frame::new()
            .fill(Color32::from_rgb(29, 31, 38))
            .inner_margin(14)
            .show(ui, |ui| {
                ui.set_min_width(ui.available_width());
                ui.horizontal_wrapped(|ui| {
                    ui.label(RichText::new(&self.title).strong().size(17.0));
                    ui.separator();
                    let mut ancestors = Vec::new();
                    let mut n = Some(self.focus);
                    while let Some(id) = n {
                        ancestors.push(id);
                        n = self
                            .graph
                            .neighbors_directed(id, Direction::Incoming)
                            .next();
                    }
                    for &id in ancestors.iter().rev() {
                        if id != *ancestors.last().unwrap() {
                            ui.weak("›");
                        }
                        if ui
                            .selectable_label(id == self.focus, self.graph[id].title())
                            .clicked()
                        {
                            focus = Some(id);
                        }
                    }
                });
                if self.graph[self.focus].children.len() > SIBLINGS_PER_PAGE {
                    ui.add_space(4.0);
                    ui.horizontal_wrapped(|ui| {
                        if ui
                            .add(
                                egui::TextEdit::singleline(&mut self.query)
                                    .hint_text("Find child layers…")
                                    .desired_width(150.0),
                            )
                            .on_hover_text("Search layer names, types, paths and nested content")
                            .changed()
                        {
                            self.filter_children();
                        }
                        if !self.query.is_empty() && ui.small_button("Clear").clicked() {
                            self.query.clear();
                            self.filter_children();
                        }
                        let count = self.matches.len();
                        if count == 0 {
                            ui.weak("No matching layers");
                        } else if count > SIBLINGS_PER_PAGE {
                            if !self.show_all {
                                let pages = count.div_ceil(SIBLINGS_PER_PAGE);
                                if ui
                                    .add_enabled(self.page > 0, egui::Button::new("‹"))
                                    .on_hover_text("Previous layers")
                                    .clicked()
                                {
                                    self.page -= 1;
                                    self.arrange();
                                }
                                ui.label(format!(
                                    "{}–{} of {count}",
                                    self.page * SIBLINGS_PER_PAGE + 1,
                                    ((self.page + 1) * SIBLINGS_PER_PAGE).min(count)
                                ));
                                if ui
                                    .add_enabled(self.page + 1 < pages, egui::Button::new("›"))
                                    .on_hover_text("Next layers")
                                    .clicked()
                                {
                                    self.page += 1;
                                    self.arrange();
                                }
                            }
                            if ui.selectable_label(self.show_all, "Show all").clicked() {
                                self.show_all = !self.show_all;
                                self.arrange();
                            }
                        } else if !self.query.is_empty() {
                            ui.weak(if count == 1 {
                                "1 match".into()
                            } else {
                                format!("{count} matches")
                            });
                        }
                    });
                }
            });
        let mut viewer = Viewer {
            component: &self.component,
            reorder: None,
            graph: &self.graph,
            fit: self.fit_on_open.then(|| ui.available_rect_before_wrap()),
            focus: None,
            inspect: None,
            connection: None,
            editable: self.editable,
        };
        self.fit_on_open = false;
        let style = SnarlStyle {
            header_drag_space: Some(vec2(0.0, 0.0)),
            node_frame: Some(
                Frame::new()
                    .inner_margin(10)
                    .corner_radius(10)
                    .fill(Color32::from_rgb(36, 39, 47))
                    .stroke(Stroke::new(1.0, Color32::from_rgb(70, 73, 86))),
            ),
            bg_frame: Some(Frame::new().fill(Color32::from_rgb(22, 24, 30))),
            pin_size: Some(9.0),
            wire_width: Some(2.0),
            collapsible: Some(false),
            min_scale: Some(0.25),
            max_scale: Some(2.5),
            ..Default::default()
        };
        if !self.message.is_empty() {
            ui.label(RichText::new(&self.message).color(Color32::from_rgb(243, 190, 130)));
        }
        SnarlWidget::new()
            .id_salt(("loom", self.generation))
            .style(style)
            .show(&mut self.board, &mut viewer, ui);
        if let Some(id) = viewer.inspect {
            command = Some(Command::Inspect {
                path: self.graph[id].path.clone(),
            });
        }
        if let Some(reorder) = viewer.reorder {
            command = Some(reorder);
        }
        focus = viewer.focus.or(focus);
        if let Some((child, parent)) = viewer.connection {
            match self.move_to(child, parent) {
                Ok(edit) => command = Some(edit),
                Err(why) => self.message = why.into(),
            }
        }
        if let Some(id) = focus {
            self.navigate(id);
        }
        command
    }
}

struct Viewer<'a> {
    component: &'a str,
    reorder: Option<Command>,
    fit: Option<egui::Rect>,
    graph: &'a DiGraph<Card, ()>,
    focus: Option<NodeIndex>,
    inspect: Option<NodeIndex>,
    connection: Option<(NodeIndex, NodeIndex)>,
    editable: bool,
}

impl Viewer<'_> {
    fn reorder_command(&self, node: NodeIndex, offset: isize) -> Option<Command> {
        if !self.editable {
            return None;
        }
        let parent = self
            .graph
            .neighbors_directed(node, Direction::Incoming)
            .next()?;
        let container = &self.graph[parent];
        if container.layer.owner != self.component || !container.accepts_flex_children() {
            return None;
        }
        let siblings = &container.children;
        let from = siblings.iter().position(|&id| id == node)?;
        let to = from.checked_add_signed(offset)?;
        let adjacent = *siblings.get(to)?;
        // Repeated instances may share a JSX anchor. A source edit would affect the whole repeat.
        for id in [node, adjacent] {
            let layer = &self.graph[id].layer;
            let anchor = layer.anchor.as_ref()?;
            if layer.instance_owner.as_ref().unwrap_or(&layer.owner) != self.component
                || siblings.iter().any(|&other| {
                    other != id && self.graph[other].layer.anchor.as_ref() == Some(anchor)
                })
            {
                return None;
            }
        }
        Some(Command::Reorder {
            parent: container.path.clone(),
            from,
            to,
        })
    }
}

impl SnarlViewer<NodeIndex> for Viewer<'_> {
    fn has_node_menu(&mut self, _: &NodeIndex) -> bool {
        self.editable
    }

    fn show_node_menu(
        &mut self,
        id: NodeId,
        _: &[InPin],
        _: &[OutPin],
        ui: &mut Ui,
        board: &mut Snarl<NodeIndex>,
    ) {
        let node = board[id];
        if ui.button("Inspect layer").clicked() {
            self.inspect = Some(node);
            ui.close();
        }
        ui.separator();
        for (offset, label) in [(-1, "Move earlier"), (1, "Move later")] {
            let command = self.reorder_command(node, offset);
            if ui
                .add_enabled(command.is_some(), egui::Button::new(label))
                .clicked()
            {
                self.reorder = command;
                ui.close();
            }
        }
    }
    fn current_transform(
        &mut self,
        transform: &mut egui::emath::TSTransform,
        board: &mut Snarl<NodeIndex>,
    ) {
        if let Some(viewport) = self.fit.take() {
            let mut bounds = egui::Rect::NOTHING;
            for node in board.nodes_info() {
                bounds = bounds.union(egui::Rect::from_min_size(node.pos, vec2(224.0, 120.0)));
            }
            let available = viewport.size() - vec2(48.0, 48.0);
            let scale = (available / bounds.size()).min_elem().clamp(0.25, 1.25);
            transform.scaling = scale;
            transform.translation = viewport.center().to_vec2() - bounds.center().to_vec2() * scale;
        }
    }
    fn title(&mut self, n: &NodeIndex) -> String {
        self.graph[*n].title().into()
    }
    fn inputs(&mut self, n: &NodeIndex) -> usize {
        usize::from(
            self.graph
                .neighbors_directed(*n, Direction::Incoming)
                .next()
                .is_some(),
        )
    }
    fn outputs(&mut self, n: &NodeIndex) -> usize {
        usize::from(
            self.graph.neighbors(*n).next().is_some()
                || matches!(
                    self.graph[*n].layer.kind.as_str(),
                    "HStack" | "VStack" | "ZStack" | "Pressable"
                ),
        )
    }
    fn show_header(
        &mut self,
        id: NodeId,
        _: &[InPin],
        _: &[OutPin],
        ui: &mut Ui,
        snarl: &mut Snarl<NodeIndex>,
    ) {
        let n = snarl[id];
        let card = &self.graph[n];
        ui.set_min_width(152.0);
        ui.horizontal(|ui| {
            let accent = card.accent();
            let (r, _) = ui.allocate_exact_size(vec2(22.0, 22.0), egui::Sense::hover());
            let paint = ui.painter();
            paint.rect_filled(r, 5.0, accent.gamma_multiply(0.24));
            let c = r.center();
            let stroke = Stroke::new(1.4, accent);
            let line = |x1, y1, x2, y2| {
                paint.line_segment([c + vec2(x1, y1), c + vec2(x2, y2)], stroke);
            };
            match card.layer.kind.as_str() {
                "Text" => {
                    line(-5., -5., 5., -5.);
                    line(0., -5., 0., 5.);
                }
                "Image" | "Icon" => {
                    paint.circle_filled(c + vec2(3., -3.), 1.6, accent);
                    line(-6., 4., -2., -1.);
                    line(-2., -1., 2., 3.);
                    line(2., 3., 4., 1.);
                }
                "Pressable" => {
                    line(-4., 4., 4., -4.);
                    line(0., -4., 4., -4.);
                    line(4., -4., 4., 0.);
                }
                "HStack" => {
                    for x in [-4., 0., 4.] {
                        line(x, -5., x, 5.);
                    }
                }
                _ => {
                    for y in [-4., 0., 4.] {
                        line(-5., y, 5., y);
                    }
                }
            }
            ui.label(RichText::new(card.title()).strong().size(16.0));
        });
    }
    fn has_body(&mut self, _: &NodeIndex) -> bool {
        true
    }
    fn show_body(
        &mut self,
        id: NodeId,
        _: &[InPin],
        _: &[OutPin],
        ui: &mut Ui,
        snarl: &mut Snarl<NodeIndex>,
    ) {
        let n = snarl[id];
        let card = &self.graph[n];
        ui.vertical(|ui| {
            ui.set_width(154.0);
            let children = &card.children;
            if !children.is_empty() {
                // Show the stacking direction and source order using each child's port color.
                let (bounds, response) =
                    ui.allocate_exact_size(vec2(140.0, 34.0), egui::Sense::hover());
                let paint = ui.painter();
                paint.rect_filled(bounds, 5.0, Color32::from_rgb(25, 27, 34));
                let inner = bounds.shrink(5.0);
                let count = children.len().min(5);
                for (i, child) in children.iter().take(count).enumerate() {
                    let mut tile = inner;
                    let t = i as f32 / count as f32;
                    match card.layer.kind.as_str() {
                        "HStack" => {
                            tile.min.x += inner.width() * t;
                            tile.max.x = tile.min.x + inner.width() / count as f32 - 2.0;
                        }
                        "ZStack" => {
                            tile = egui::Rect::from_min_size(
                                inner.min + vec2(t * 60.0, t * 10.0),
                                vec2(64.0, 14.0),
                            );
                        }
                        _ => {
                            tile.min.y += inner.height() * t;
                            tile.max.y =
                                tile.min.y + (inner.height() / count as f32 - 1.5).max(1.0);
                        }
                    }
                    paint.rect_filled(tile, 2.0, self.graph[*child].accent().gamma_multiply(0.8));
                }
                response.on_hover_text(format!("{} child layers in source order", children.len()));
            }
            if let Some(s) = card.detail() {
                ui.add(
                    egui::Label::new(
                        RichText::new(&s)
                            .size(12.0)
                            .color(Color32::from_rgb(194, 199, 213)),
                    )
                    .truncate(),
                )
                .on_hover_text(s);
            }
            ui.horizontal(|ui| {
                let count = card.children.len();
                let noun = if count == 1 { "child" } else { "children" };
                if count > 0 && ui.small_button(format!("{count} {noun}  ›")).clicked() {
                    self.focus = Some(n);
                }
                if self.editable && ui.small_button("Inspect").clicked() {
                    self.inspect = Some(n);
                }
            });
        });
    }
    #[allow(refining_impl_trait)]
    fn show_input(&mut self, _: &InPin, ui: &mut Ui, _: &mut Snarl<NodeIndex>) -> PinInfo {
        ui.allocate_space(vec2(0.0, 10.0));
        PinInfo::circle().with_fill(Color32::from_rgb(157, 169, 194))
    }
    #[allow(refining_impl_trait)]
    fn show_output(&mut self, pin: &OutPin, ui: &mut Ui, snarl: &mut Snarl<NodeIndex>) -> PinInfo {
        ui.allocate_space(vec2(0.0, 10.0));
        PinInfo::circle().with_fill(self.graph[snarl[pin.id.node]].accent())
    }
    fn connect(&mut self, from: &OutPin, to: &InPin, snarl: &mut Snarl<NodeIndex>) {
        self.connection = Some((snarl[to.id.node], snarl[from.id.node]));
    }
    fn disconnect(&mut self, _: &OutPin, _: &InPin, _: &mut Snarl<NodeIndex>) {}
    fn drop_inputs(&mut self, _: &InPin, _: &mut Snarl<NodeIndex>) {}
    fn drop_outputs(&mut self, _: &OutPin, _: &mut Snarl<NodeIndex>) {}
    fn draw_background(
        &mut self,
        _: Option<&egui_snarl::ui::BackgroundPattern>,
        viewport: &egui::Rect,
        _: &SnarlStyle,
        _: &egui::Style,
        painter: &egui::Painter,
        _: &Snarl<NodeIndex>,
    ) {
        let scale = painter
            .ctx()
            .layer_transform_to_global(painter.layer_id())
            .map_or(1.0, |transform| transform.scaling);
        let pitch = if scale < 0.5 {
            72.0
        } else if scale < 0.9 {
            48.0
        } else {
            24.0
        };
        for x in (viewport.left() / pitch).floor() as i32..=(viewport.right() / pitch).ceil() as i32
        {
            for y in
                (viewport.top() / pitch).floor() as i32..=(viewport.bottom() / pitch).ceil() as i32
            {
                painter.circle_filled(
                    pos2(x as f32 * pitch, y as f32 * pitch),
                    1.0,
                    Color32::from_rgb(49, 52, 63),
                );
            }
        }
    }
}

#[cfg(any(target_os = "macos", target_os = "ios", target_arch = "wasm32"))]
mod app;
#[cfg(any(target_os = "macos", target_os = "ios", target_arch = "wasm32"))]
pub use app::*;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn large_branch_keeps_source_paths_through_paging_and_nested_search() {
        use serde_json::json;
        let children: Vec<_> = (0..160).map(|i| json!({
            "owner": "Feed", "type": "VStack", "display": "Post",
            "children": [{"owner":"Feed","type":"Text","props":{"content":format!("Photo {i}")}}]
        })).collect();
        let document = json!({"title":"Feed","component":"Feed","scene":{
            "type":"VStack","owner":"Feed","children":children
        }});
        let mut editor = GraphEditor::from_json(&document.to_string(), true).unwrap();
        let visible_paths = |editor: &GraphEditor| {
            editor
                .board
                .nodes()
                .map(|id| editor.graph[*id].path.clone())
                .collect::<Vec<_>>()
        };
        assert_eq!(editor.board.nodes().count(), 1 + SIBLINGS_PER_PAGE);
        editor.page = (160 - 1) / SIBLINGS_PER_PAGE;
        editor.arrange();
        assert_eq!(
            visible_paths(&editor),
            ["0", "0.156", "0.157", "0.158", "0.159"]
        );
        editor.query = " PHOTO 159 ".into();
        editor.filter_children();
        assert_eq!(visible_paths(&editor), ["0", "0.159"]);
        let root = editor.focus;
        editor.navigate(editor.matches[0]);
        editor.navigate(root);
        assert_eq!(editor.query, " PHOTO 159 ");
        assert_eq!(visible_paths(&editor), ["0", "0.159"]);
        assert_eq!(editor.page, 0);
        editor.query = "missing".into();
        editor.filter_children();
        assert_eq!(visible_paths(&editor), ["0"]);
        editor.show_all = true;
        editor.query.clear();
        editor.filter_children();
        assert_eq!(editor.board.nodes().count(), 161);
    }

    #[test]
    fn context_reorder_uses_source_order_and_requires_distinct_editable_anchors() {
        let source = include_str!("../web/composition.json");
        let command = |source: &str, index: usize, offset, editable| {
            let editor = GraphEditor::from_json(source, editable).unwrap();
            let viewer = Viewer {
                graph: &editor.graph,
                component: &editor.component,
                fit: None,
                focus: None,
                inspect: None,
                reorder: None,
                connection: None,
                editable,
            };
            viewer.reorder_command(editor.graph[editor.focus].children[index], offset)
        };
        assert!(matches!(
            command(source, 1, 1, true),
            Some(Command::Reorder { from: 1, to: 2, .. })
        ));
        assert!(matches!(
            command(source, 1, -1, true),
            Some(Command::Reorder { from: 1, to: 0, .. })
        ));
        assert!(command(source, 0, -1, true).is_none());
        assert!(command(source, 3, 1, true).is_none());
        assert!(command(source, 1, 1, false).is_none());
        let mut doc: serde_json::Value = serde_json::from_str(source).unwrap();
        doc["scene"]["children"][3]["insertionAnchor"] = "cover".into();
        assert!(command(&doc.to_string(), 1, 1, true).is_none());
        doc["scene"]["children"][3]["insertionAnchor"] = "save".into();
        doc["scene"]["children"][1]["instanceOwner"] = "External".into();
        assert!(command(&doc.to_string(), 1, 1, true).is_none());
    }

    #[test]
    fn moves_are_validated_before_dispatch() {
        let source = include_str!("../web/composition.json");
        let editor = GraphEditor::from_json(source, true).unwrap();
        let at = |path| {
            editor
                .graph
                .node_indices()
                .find(|&i| editor.graph[i].path == path)
                .unwrap()
        };
        assert!(matches!(
            editor.move_to(at("0.2"), at("0.0")),
            Ok(Command::Move { .. })
        ));
        assert!(editor.move_to(at("0.2"), at("0.1")).is_err());
        assert!(editor.move_to(at("0.0"), at("0.0")).is_err());
        assert!(editor.move_to(at("0.2"), at("0")).is_err());
        let preview = GraphEditor::from_json(source, false).unwrap();
        assert!(preview.move_to(at("0.2"), at("0.0")).is_err());
    }
}
