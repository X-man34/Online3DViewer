import { AddDiv } from '../engine/viewer/domutils.js';
import { PopupDialog } from './dialog.js';
import { AddSvgIconElement } from './utils.js';

// Items: { name, icon, checked, shortcut, disabled, onClick } or { separator : true }.
// An item with checked set to true or false reserves room for a check mark.
export function ShowMenu (items, calculatePosition)
{
    let popup = new PopupDialog ();
    let contentDiv = popup.Init (() => {
        return calculatePosition (contentDiv);
    });
    contentDiv.classList.add ('ov_menu');
    for (let item of items) {
        if (item.separator) {
            AddDiv (contentDiv, 'ov_menu_separator');
            continue;
        }
        let itemDiv = AddDiv (contentDiv, 'ov_menu_item');
        if (item.disabled) {
            itemDiv.classList.add ('disabled');
        }
        let iconDiv = AddDiv (itemDiv, 'ov_menu_item_icon');
        if (item.checked === true) {
            AddSvgIconElement (iconDiv, 'check', 'selected');
        } else if (item.icon) {
            AddSvgIconElement (iconDiv, item.icon);
        }
        AddDiv (itemDiv, 'ov_menu_item_name', item.name);
        if (item.shortcut) {
            AddDiv (itemDiv, 'ov_menu_item_shortcut', item.shortcut);
        }
        if (!item.disabled) {
            itemDiv.addEventListener ('click', () => {
                popup.Close ();
                item.onClick ();
            });
        }
    }
    popup.Open ();
    return popup;
}

export function CalculateMenuPositionBelowElement (elementDiv, contentDiv)
{
    let rect = elementDiv.getBoundingClientRect ();
    let left = rect.left;
    let maxLeft = window.innerWidth - contentDiv.offsetWidth - 8;
    if (left > maxLeft) {
        left = Math.max (maxLeft, 8);
    }
    return {
        x : left,
        y : rect.bottom + 4
    };
}

export function ShowMenuBelowElement (elementDiv, items)
{
    return ShowMenu (items, (contentDiv) => {
        return CalculateMenuPositionBelowElement (elementDiv, contentDiv);
    });
}
