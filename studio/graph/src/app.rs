use super::{Command, GraphEditor};

pub struct GraphApp {
    pub editor: GraphEditor,
    pub dispatch: Box<dyn FnMut(Command, &egui::Context)>,
}

impl eframe::App for GraphApp {
    #[cfg(target_os = "ios")]
    fn raw_input_hook(&mut self, ctx: &egui::Context, input: &mut egui::RawInput) {
        unsafe extern "C" {
            fn LoomGraphSafeArea(insets: *mut f32);
        }
        let mut insets = [0.0; 4];
        // UIKit provides points for the current scene, including after rotation.
        unsafe {
            LoomGraphSafeArea(insets.as_mut_ptr());
        }
        let [top, right, bottom, left] = insets.map(|v| v / ctx.zoom_factor());
        input.safe_area_insets = Some(egui::SafeAreaInsets(egui::epaint::MarginF32 {
            top,
            right,
            bottom,
            left,
        }));
    }

    fn ui(&mut self, ui: &mut egui::Ui, _: &mut eframe::Frame) {
        #[cfg(target_os = "ios")]
        let ui = &mut ui.new_child(
            egui::UiBuilder::new().max_rect(ui.max_rect().intersect(ui.ctx().content_rect())),
        );
        egui::CentralPanel::default()
            .frame(egui::Frame::NONE)
            .show(ui, |ui| {
                if let Some(command) = self.editor.show(ui) {
                    (self.dispatch)(command, ui.ctx());
                }
            });
    }
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen]
pub struct WebGraph(eframe::WebRunner);

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen]
impl WebGraph {
    #[wasm_bindgen::prelude::wasm_bindgen(js_name = start)]
    pub async fn start(
        canvas: web_sys::HtmlCanvasElement,
        document: String,
        on_command: js_sys::Function,
    ) -> Result<WebGraph, wasm_bindgen::JsValue> {
        let editor = GraphEditor::from_json(&document, true)?;
        let runner = eframe::WebRunner::new();
        runner
            .start(
                canvas,
                Default::default(),
                Box::new(move |context| {
                    context.egui_ctx.set_theme(egui::Theme::Dark);
                    Ok(Box::new(GraphApp {
                        editor,
                        dispatch: Box::new(move |command, _| {
                            let json = serde_json::to_string(&command).unwrap();
                            let _ = on_command.call1(&wasm_bindgen::JsValue::NULL, &json.into());
                        }),
                    }))
                }),
            )
            .await?;
        Ok(Self(runner))
    }
    pub fn destroy(&self) {
        self.0.destroy();
    }
}
