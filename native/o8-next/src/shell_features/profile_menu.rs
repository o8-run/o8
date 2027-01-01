use super::*;
use std::sync::Arc;
// The rail's profile button and its quick settings menu (SettingsQuickDrawer.tsx):
// Account, Settings, Appearance and Get help, anchored beside the button.
struct ProfileMenu;
register_shell_feature!(ProfileMenu);
impl ShellFeature for ProfileMenu {
    fn keys(&self) -> &'static [KeyContext] {
        &[KeyContext {
            order: 10,
            dispatch: |s, event, window, cx| {
                if event.keystroke.key == "escape"
                    && s.features.read::<Menu>().is_some_and(|menu| menu.open)
                {
                    close(s, cx);
                    s.restore_focus(window, cx);
                    return KeyResult::Handled;
                }
                KeyResult::Unhandled
            },
        }]
    }
    // The dock places the profile itself, first on the left (Q 2026-11-09).
}

const DOCS_URL: &str = "https://o8.run/docs";
const DISCORD_URL: &str = "https://o8.run/discord";

#[derive(Default)]
struct Menu {
    open: bool,
    appearance: bool,
    help: bool,
    /// Asked for once per connection; opening the menu asks again, which is
    /// how a sign-in or sign-out reaches the rail.
    photo_asked: bool,
    photo: Option<Arc<gpui::Image>>,
    /// Opened by a click, so leaving the pointer does not close it.
    pinned: bool,
    /// Bumped on every hover in and out, so a stale close timer does nothing.
    leave: u64,
}

/// Hovering the avatar opens the menu (Q 2026-11-09).
fn hover_open(s: &mut Shell, cx: &mut Context<Shell>) {
    let menu = s.features.get::<Menu>();
    menu.leave += 1;
    if !menu.open {
        menu.open = true;
        load_photo(s, cx);
        cx.notify();
    }
}

/// Leaving the avatar and the menu closes a hover-opened menu after 200 ms.
fn hover_leave(s: &mut Shell, cx: &mut Context<Shell>) {
    let menu = s.features.get::<Menu>();
    menu.leave += 1;
    if menu.pinned {
        return;
    }
    let generation = menu.leave;
    cx.spawn(async move |this, cx| {
        cx.background_executor()
            .timer(std::time::Duration::from_millis(200))
            .await;
        let _ = this.update(cx, |this, cx| {
            let menu = this.features.get::<Menu>();
            if menu.open && !menu.pinned && menu.leave == generation {
                close(this, cx);
            }
        });
    })
    .detach();
}

/// The account photo, or None for anything that isn't a usable image.
fn read_photo(client: &Client) -> Option<gpui::Image> {
    const LIMIT: u64 = 2 * 1024 * 1024;
    let url = client.url("/api/panel/account/avatar").ok()?;
    let response = crate::client::get_with_retry(|| client.request("GET", &url).call()).ok()?;
    if response.status() != 200 {
        return None;
    }
    let format = gpui::ImageFormat::from_mime_type(
        response.header("Content-Type")?.split(';').next()?.trim(),
    )?;
    let mut bytes = Vec::new();
    std::io::Read::read_to_end(
        &mut std::io::Read::take(response.into_reader(), LIMIT),
        &mut bytes,
    )
    .ok()?;
    (!bytes.is_empty()).then(|| gpui::Image::from_bytes(format, bytes))
}

fn load_photo(s: &mut Shell, cx: &mut Context<Shell>) {
    s.features.get::<Menu>().photo_asked = true;
    let client = s.client.clone();
    let task = cx
        .background_executor()
        .spawn(async move { read_photo(&client) });
    cx.spawn(async move |this, cx| {
        let photo = task.await;
        let _ = this.update(cx, |this, cx| {
            this.features.get::<Menu>().photo = photo.map(Arc::new);
            cx.notify();
        });
    })
    .detach();
}

fn close(s: &mut Shell, cx: &mut Context<Shell>) {
    let menu = s.features.get::<Menu>();
    menu.open = false;
    menu.pinned = false;
    menu.appearance = false;
    menu.help = false;
    cx.notify();
}

pub(crate) fn button(s: &mut Shell, window: &mut Window, cx: &mut Context<Shell>) -> gpui::AnyElement {
    if s.connected && !s.features.get::<Menu>().photo_asked {
        load_photo(s, cx);
    }
    let open = s.features.get::<Menu>().open;
    let photo = s.features.get::<Menu>().photo.clone();
    let viewport = window.viewport_size();
    div()
        .relative()
        .flex_shrink_0()
        .child(
            div()
                .id("shell-profile")
                .debug_selector(|| "shell-profile".into())
                .size(px(super::super::rail::TARGET))
                .flex()
                .items_center()
                .justify_center()
                .rounded(px(10.))
                .cursor_pointer()
                .when(open, |button| button.bg(theme().hover))
                .hover(|button| button.bg(theme().hover))
                // The tooltip would sit over the open menu.
                .when(!open, |button| {
                    button.tooltip(|_, cx| {
                        cx.new(|_| crate::icon::Tip("Account and settings".into()))
                            .into()
                    })
                })
                // Classic's rail: the account photo, or the account icon without one.
                .child(match photo {
                    Some(photo) => gpui::img(photo)
                        .size(px(22.))
                        .rounded_full()
                        .object_fit(gpui::ObjectFit::Cover)
                        .into_any_element(),
                    None => crate::icon::stroke(
                        ACCOUNT,
                        if open {
                            theme().text
                        } else {
                            theme().text_secondary
                        },
                        19.,
                        1.8,
                    )
                    .into_any_element(),
                })
                .on_hover(cx.listener(|this, hovered: &bool, _, cx| {
                    if *hovered {
                        hover_open(this, cx);
                    } else {
                        hover_leave(this, cx);
                    }
                }))
                // A click pins the menu open, or closes a pinned one.
                .on_click(cx.listener(|this, _, window, cx| {
                    let menu = this.features.get::<Menu>();
                    if menu.open && menu.pinned {
                        close(this, cx);
                    } else {
                        menu.open = true;
                        menu.pinned = true;
                        load_photo(this, cx);
                        this.capture(window, cx);
                        cx.notify();
                    }
                })),
        )
        .when(open, |anchor| {
            anchor.child(menu(s, f32::from(viewport.width), cx))
        })
        .into_any_element()
}

/// One menu row: a framed glyph, the label, and a trailing hint.
fn row(
    id: &'static str,
    glyph: &'static str,
    label: &'static str,
    trailing: impl IntoElement,
) -> gpui::Stateful<gpui::Div> {
    div()
        .id(id)
        .debug_selector(move || id.into())
        .w_full()
        .min_h(px(30.))
        .px(px(7.))
        .flex()
        .items_center()
        .gap(px(8.))
        .rounded(px(9.))
        .cursor_pointer()
        .hover(|row| row.bg(theme().hover))
        .child(
            div()
                .size(px(17.))
                .flex_shrink_0()
                .flex()
                .items_center()
                .justify_center()
                .rounded(px(6.))
                .bg(theme().surface_raised)
                .child(crate::icon::stroke(glyph, theme().text_muted, 13., 1.8)),
        )
        .child(
            div()
                .flex_1()
                .text_size(px(13.5))
                .font_weight(gpui::FontWeight::LIGHT)
                .text_color(theme().text)
                .child(label),
        )
        .child(trailing)
}

fn shortcut(keys: &'static str) -> gpui::Div {
    div()
        .font_family(theme().font_mono)
        .text_size(px(10.))
        .text_color(theme().text_faint)
        .child(keys)
}

fn chevron(open: bool) -> impl IntoElement {
    crate::icon::stroke(
        if open { CHEVRON_DOWN } else { CHEVRON_RIGHT },
        theme().text_muted,
        12.,
        1.8,
    )
}

fn separator() -> gpui::Div {
    div().h(px(1.)).w_full().bg(theme().border)
}

fn menu(s: &mut Shell, viewport_width: f32, cx: &mut Context<Shell>) -> gpui::AnyElement {
    let menu = s.features.get::<Menu>();
    let (appearance, help) = (menu.appearance, menu.help);
    let current = crate::theme::appearance_name();
    let width = (viewport_width - 24.).clamp(246., 280.);
    let modes = [
        ("profile-appearance-light", "Light", "light"),
        ("profile-appearance-dark", "Dark", "dark"),
        ("profile-appearance-glass", "All Glass", "glass"),
    ];
    let body = div()
        .p(px(7.))
        .flex()
        .flex_col()
        .gap(px(4.))
        .child(
            row("profile-account", ACCOUNT, "Account", chevron(false)).on_click(cx.listener(
                |this, _, window, cx| {
                    close(this, cx);
                    this.execute(Command::Settings, window, cx);
                },
            )),
        )
        .child(separator())
        .child(
            row("profile-settings", SETTINGS, "Settings", shortcut("⌘,")).on_click(cx.listener(
                |this, _, window, cx| {
                    close(this, cx);
                    this.execute(Command::Settings, window, cx);
                },
            )),
        )
        .child(
            row(
                "profile-appearance",
                CONTRAST,
                "Appearance",
                div()
                    .flex()
                    .items_center()
                    .gap(px(6.))
                    .child(
                        div()
                            .text_size(px(10.))
                            .text_color(theme().text_muted)
                            .child(match current {
                                "glass" => "All Glass",
                                "light" => "Light Solid",
                                _ => "Dark Solid",
                            }),
                    )
                    .child(chevron(appearance)),
            )
            .on_click(cx.listener(|this, _, _, cx| {
                let menu = this.features.get::<Menu>();
                menu.appearance = !menu.appearance;
                cx.notify();
            })),
        )
        .when(appearance, |body| {
            body.child(
                div()
                    .pl(px(25.))
                    .pr(px(4.))
                    .flex()
                    .flex_col()
                    .gap(px(2.))
                    .children(modes.into_iter().map(|(id, label, mode)| {
                        let selected = mode == current;
                        div()
                            .id(id)
                            .debug_selector(move || id.into())
                            .min_h(px(30.))
                            .pl(px(10.))
                            .pr(px(8.))
                            .flex()
                            .items_center()
                            .justify_between()
                            .rounded(px(8.))
                            .text_size(px(12.))
                            .text_color(theme().text)
                            .cursor_pointer()
                            .when(selected, |option| option.bg(theme().hover))
                            .hover(|option| option.bg(theme().hover))
                            .child(label)
                            .when(selected, |option| {
                                option.child(crate::icon::stroke(CHECK, theme().accent, 13., 2.))
                            })
                            .on_click(cx.listener(move |this, _, window, cx| {
                                close(this, cx);
                                this.set_appearance(mode, window, cx);
                            }))
                    })),
            )
        })
        .child(separator())
        .child(
            row("profile-help", BOOK, "Get help", chevron(help)).on_click(cx.listener(
                |this, _, _, cx| {
                    let menu = this.features.get::<Menu>();
                    menu.help = !menu.help;
                    cx.notify();
                },
            )),
        )
        .when(help, |body| {
            body.child(
                div()
                    .pl(px(28.))
                    .pr(px(4.))
                    .pb(px(3.))
                    .flex()
                    .flex_col()
                    .gap(px(2.))
                    .child(
                        row(
                            "profile-shortcuts",
                            HELP,
                            "Keyboard shortcuts",
                            shortcut("⌘/"),
                        )
                        .on_click(cx.listener(|this, _, window, cx| {
                            close(this, cx);
                            this.execute(Command::ShortcutReference, window, cx);
                        })),
                    )
                    .child(
                        row(
                            "profile-discord",
                            MESSAGE,
                            "Community Discord",
                            crate::icon::stroke(EXTERNAL, theme().text_faint, 11., 1.8),
                        )
                        .on_click(cx.listener(|_, _, _, cx| crate::external_open::url(cx, DISCORD_URL))),
                    )
                    .child(
                        row(
                            "profile-docs",
                            GLOBE,
                            "Documentation",
                            crate::icon::stroke(EXTERNAL, theme().text_faint, 11., 1.8),
                        )
                        .on_click(cx.listener(|_, _, _, cx| crate::external_open::url(cx, DOCS_URL))),
                    ),
            )
        });
    // SettingsQuickDrawer opens 8 px above the button, left-aligned to it.
    div()
        .absolute()
        .left(px(0.))
        .top(px(-8.))
        .child(
            gpui::deferred(
                gpui::anchored()
                    .position(gpui::point(px(0.), px(0.)))
                    .child(
                        div()
                            .id("profile-menu-backdrop")
                            .w(px(100_000.))
                            .h(px(100_000.))
                            .on_mouse_down(
                                gpui::MouseButton::Left,
                                cx.listener(|this, _, _, cx| close(this, cx)),
                            ),
                    ),
            )
            .with_priority(1),
        )
        .child(
            gpui::deferred(
                gpui::anchored()
                    .anchor(gpui::Corner::BottomLeft)
                    .snap_to_window_with_margin(px(12.))
                    .child(
                        div()
                            .id("profile-menu")
                            .debug_selector(|| "profile-menu".into())
                            .occlude()
                            .on_hover(cx.listener(|this, hovered: &bool, _, cx| {
                                if *hovered {
                                    this.features.get::<Menu>().leave += 1;
                                } else {
                                    hover_leave(this, cx);
                                }
                            }))
                            .w(px(width))
                            .max_h(px(340.))
                            .overflow_y_scroll()
                            .rounded(px(12.))
                            .bg(crate::theme::popover_background())
                            .border_1()
                            .border_color(theme().border)
                            .shadow_lg()
                            .child(body),
                    ),
            )
            .with_priority(2),
        )
        .into_any_element()
}

// Lucide paths, as the desktop menu draws them.
const ACCOUNT: &str = "M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20Z M12 7a3 3 0 1 0 0 6 3 3 0 1 0 0-6Z M7 20.662V19a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v1.662";
const SETTINGS: &str =
    "M20 7h-9 M14 17H5 M17 14a3 3 0 1 0 0 6 3 3 0 1 0 0-6Z M7 4a3 3 0 1 0 0 6 3 3 0 1 0 0-6Z";
const CONTRAST: &str = "M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20Z M12 18a6 6 0 0 0 0-12v12z";
const BOOK: &str = "M12 7v14 M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z";
const HELP: &str =
    "M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20Z M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3 M12 17h.01";
const MESSAGE: &str = "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z";
const GLOBE: &str = "M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20Z M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20 M2 12h20";
const EXTERNAL: &str =
    "M15 3h6v6 M10 14 21 3 M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6";
const CHEVRON_RIGHT: &str = "m9 18 6-6-6-6";
const CHEVRON_DOWN: &str = "m6 9 6 6 6-6";
const CHECK: &str = "m5 12 4 4L19 6";

impl Shell {
    /// Light, Dark or All Glass, switched in place: the window's material
    /// follows, every view repaints, and the choice is kept for next launch.
    pub(crate) fn set_appearance(
        &mut self,
        mode: &str,
        window: &mut Window,
        cx: &mut Context<Shell>,
    ) {
        // Settings tunes All Glass the same way. A new backdrop kind applies
        // the material again; a veil change only repaints.
        let glass = crate::theme::glass_settings();
        let tuned = if let Some(kind) = mode.strip_prefix("glass-backdrop:") {
            Some(crate::theme::Glass {
                vivid: kind == "vivid",
                ..glass
            })
        } else {
            mode.strip_prefix("glass-veil:")
                .and_then(|veil| veil.parse::<f32>().ok())
                .map(|veil| crate::theme::Glass { veil, ..glass })
        };
        let changed = match tuned {
            Some(tuned) => {
                let backdrop = crate::theme::set_glass(tuned);
                if !backdrop {
                    window.refresh();
                }
                backdrop
            }
            None => crate::theme::set_appearance(mode),
        };
        if changed {
            self.system_glass = crate::shell::material::switch(window, self.offscreen);
            window.refresh();
        }
        cx.notify();
    }
}
