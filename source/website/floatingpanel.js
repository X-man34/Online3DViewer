import { AddDiv, ShowDomElement } from '../engine/viewer/domutils.js';
import { AddSvgIconElement, InstallTooltip } from './utils.js';

// A panel that floats over the 3D view, opened from a button in the tool rail.
// Only one panel is open at a time, and opening or closing one never resizes the view.
export class FloatingPanel
{
    constructor (hostDiv, id, title, callbacks)
    {
        this.id = id;
        this.callbacks = callbacks;
        this.mainDiv = AddDiv (hostDiv, 'ov_floating_panel');
        this.titleDiv = AddDiv (this.mainDiv, 'ov_floating_panel_title');
        this.titleTextDiv = AddDiv (this.titleDiv, 'ov_floating_panel_title_text', title);
        this.closeButton = AddSvgIconElement (this.titleDiv, 'close', 'ov_floating_panel_close');
        this.closeButton.setAttribute ('title', title);
        this.closeButton.addEventListener ('click', () => {
            this.callbacks.onCloseRequested ();
        });
        this.bodyDiv = AddDiv (this.mainDiv, 'ov_floating_panel_body ov_thin_scrollbar');
        ShowDomElement (this.mainDiv, false);
    }

    GetId ()
    {
        return this.id;
    }

    GetBodyDiv ()
    {
        return this.bodyDiv;
    }

    SetTitle (title)
    {
        this.titleTextDiv.innerHTML = title;
    }

    Show (show)
    {
        ShowDomElement (this.mainDiv, show);
    }
}

export class ToolRailButton
{
    constructor (parentDiv, icon, title, onClick)
    {
        this.buttonDiv = AddDiv (parentDiv, 'ov_tool_rail_button');
        this.iconDiv = AddSvgIconElement (this.buttonDiv, icon);
        this.buttonDiv.setAttribute ('aria-label', title);
        InstallTooltip (this.buttonDiv, title, 'right');
        this.buttonDiv.addEventListener ('click', onClick);
    }

    SetOpen (isOpen)
    {
        this.buttonDiv.classList.toggle ('open', isOpen);
    }

    // A tool can stay in effect after its panel is closed, like an applied section view.
    SetActive (isActive)
    {
        this.buttonDiv.classList.toggle ('active', isActive);
    }

    Show (show)
    {
        ShowDomElement (this.buttonDiv, show);
    }
}

export class FloatingPanelHost
{
    constructor (railDiv, hostDiv)
    {
        this.railDiv = railDiv;
        this.hostDiv = hostDiv;
        this.entries = new Map ();
        this.openId = null;
    }

    // callbacks: onOpen (panel), onClose (panel), onResize (panel)
    AddPanel (id, icon, title, callbacks)
    {
        let panel = new FloatingPanel (this.hostDiv, id, title, {
            onCloseRequested : () => {
                this.Close ();
            }
        });
        let button = new ToolRailButton (this.railDiv, icon, title, () => {
            this.Toggle (id);
        });
        this.entries.set (id, {
            panel : panel,
            button : button,
            callbacks : callbacks
        });
        return panel;
    }

    AddSeparator ()
    {
        AddDiv (this.railDiv, 'ov_tool_rail_separator');
    }

    GetPanel (id)
    {
        return this.entries.get (id).panel;
    }

    GetButton (id)
    {
        return this.entries.get (id).button;
    }

    GetOpenId ()
    {
        return this.openId;
    }

    IsOpen (id)
    {
        return this.openId === id;
    }

    Toggle (id)
    {
        if (this.openId === id) {
            this.Close ();
        } else {
            this.Open (id);
        }
    }

    Open (id)
    {
        if (this.openId === id) {
            return;
        }
        this.Close ();
        let entry = this.entries.get (id);
        this.openId = id;
        entry.panel.Show (true);
        entry.button.SetOpen (true);
        if (entry.callbacks.onOpen) {
            entry.callbacks.onOpen (entry.panel);
        }
        this.Resize ();
    }

    Close ()
    {
        if (this.openId === null) {
            return;
        }
        let entry = this.entries.get (this.openId);
        this.openId = null;
        entry.panel.Show (false);
        entry.button.SetOpen (false);
        if (entry.callbacks.onClose) {
            entry.callbacks.onClose (entry.panel);
        }
    }

    Resize ()
    {
        if (this.openId === null) {
            return;
        }
        let entry = this.entries.get (this.openId);
        if (entry.callbacks.onResize) {
            entry.callbacks.onResize (entry.panel);
        }
    }
}
