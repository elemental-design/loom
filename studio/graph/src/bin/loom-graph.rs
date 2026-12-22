#[cfg(target_os = "ios")]
struct Console;
#[cfg(target_os = "ios")]
impl log::Log for Console {
    fn enabled(&self, metadata: &log::Metadata) -> bool {
        metadata.level() <= log::Level::Warn
    }
    fn log(&self, record: &log::Record) {
        if self.enabled(record.metadata()) {
            eprintln!("{}: {}", record.target(), record.args());
        }
    }
    fn flush(&self) {}
}
#[cfg(any(target_os = "macos", target_os = "ios"))]
fn main() -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(target_os = "ios")]
    {
        log::set_logger(&Console).unwrap();
        log::set_max_level(log::LevelFilter::Warn);
    }
    #[cfg(target_os = "macos")]
    let editable = std::env::args().nth(1).as_deref() == Some("--studio-stdin");
    #[cfg(target_os = "macos")]
    let source = if editable {
        std::io::read_to_string(std::io::stdin())?
    } else {
        include_str!("../../web/composition.json").to_owned()
    };
    #[cfg(target_os = "ios")]
    let editable = false;
    #[cfg(target_os = "ios")]
    let source =
        std::fs::read_to_string(std::env::current_exe()?.with_file_name("composition.json"))?;
    let editor = loom_graph::GraphEditor::from_json(&source, editable)?;
    let options = eframe::NativeOptions {
        #[cfg(target_os = "ios")]
        wgpu_options: {
            let mut config = eframe::WgpuConfiguration::default();
            if let eframe::egui_wgpu::WgpuSetup::CreateNew(setup) = &mut config.wgpu_setup {
                let descriptor = setup.device_descriptor.clone();
                setup.device_descriptor = std::sync::Arc::new(move |adapter| {
                    let mut device = descriptor(adapter);
                    device.required_limits = device
                        .required_limits
                        .or_worse_values_from(&adapter.limits());
                    device
                });
            }
            config
        },
        viewport: egui::ViewportBuilder::default()
            .with_inner_size([1000.0, 680.0])
            .with_min_inner_size([540.0, 360.0]),
        ..Default::default()
    };
    eframe::run_native(
        "Loom · Component graph",
        options,
        Box::new(move |context| {
            #[cfg(target_os = "ios")]
            {
                use raw_window_handle::{HasWindowHandle, RawWindowHandle};
                unsafe extern "C" {
                    fn LoomAttachGraphView(view: *mut std::ffi::c_void);
                }
                if let RawWindowHandle::UiKit(handle) = context.window_handle()?.as_raw() {
                    // UIKit created this view on the main thread. The bridge only retains a weak window reference.
                    unsafe { LoomAttachGraphView(handle.ui_view.as_ptr()) }
                }
            }
            context.egui_ctx.set_theme(egui::Theme::Dark);
            Ok(Box::new(loom_graph::GraphApp {
                editor,
                dispatch: Box::new(|command, ctx| {
                    println!("{}", serde_json::to_string(&command).unwrap());
                    ctx.send_viewport_cmd(egui::ViewportCommand::Close);
                }),
            }))
        }),
    )?;
    Ok(())
}
#[cfg(not(any(target_os = "macos", target_os = "ios")))]
fn main() {}
