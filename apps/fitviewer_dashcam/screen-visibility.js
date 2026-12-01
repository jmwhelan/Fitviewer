'use strict';

function watchScreen(ctx, screen, changed) {
    const { app, ui } = ctx;
    let foreground = true;
    let closed = false;

    ui.onVisible((name, shown) => {
        if (name !== screen) return;
        if (shown) foreground = true;
        changed();
    });
    ui.onFocus((name) => { if (name === screen) changed(); });
    if (ui.onTop) ui.onTop((top) => {
        if (top === screen) foreground = true;
        changed();
    });
    app.on('entryPointExecute', () => { foreground = true; changed(); });
    app.on('changeVisibility', (event) => {
        if (event && typeof event.visible === 'boolean') foreground = event.visible;
        changed();
    });
    app.on('shutdown', () => { closed = true; changed(); });

    return () => !closed && foreground && ui.isVisible(screen) && ui.hasFocus(screen) &&
        (!ui.topScreen || ui.topScreen() === screen);
}

module.exports = { watchScreen };
