import { IsDefined } from '../engine/core/core.js';
import { TreeViewButton, TreeViewButtonItem, TreeViewGroupButtonItem, TreeViewSingleItem } from './treeview.js';

export const NavigatorItemRecurse =
{
    No : 0,
    Parents : 1,
    Children : 2,
    All : 3
};

export class MaterialItem extends TreeViewSingleItem
{
    constructor (name, materialIndex, callbacks)
    {
        super (name);
        this.OnClick (() => {
            callbacks.onSelected (materialIndex);
        });
    }
}

export class MeshItem extends TreeViewButtonItem
{
    constructor (name, icon, meshInstanceId, callbacks)
    {
        super (name, 'tree_mesh');

        this.meshInstanceId = meshInstanceId;
        this.visible = true;
        this.transparent = false;

        this.showHideButton = new TreeViewButton ('visible');
        this.showHideButton.OnClick (() => {
            callbacks.onShowHide (this.meshInstanceId);
        });
        this.AppendButton (this.showHideButton);

        this.OnClick ((ev) => {
            callbacks.onSelected (this.meshInstanceId, ev);
        });
        this.OnDoubleClick (() => {
            callbacks.onFitToWindow (this.meshInstanceId);
        });
        if (IsDefined (callbacks.onContextMenu)) {
            this.OnContextMenu ((ev) => {
                callbacks.onContextMenu (this.meshInstanceId, ev);
            });
        }
    }

    GetMeshInstanceId ()
    {
        return this.meshInstanceId;
    }

    IsVisible ()
    {
        return this.visible;
    }

    IsTransparent ()
    {
        return this.transparent;
    }

    SetTransparent (transparent)
    {
        this.transparent = transparent;
        this.UpdateStateIcon ();
    }

    // The row icon shows if the part is shown, see-through or hidden, like in eDrawings.
    UpdateStateIcon ()
    {
        if (!this.visible) {
            this.SetIcon ('hidden');
        } else if (this.transparent) {
            this.SetIcon ('transparent');
        } else {
            this.SetIcon ('tree_mesh');
        }
        this.mainElement.classList.toggle ('hidden_item', !this.visible);
        this.mainElement.classList.toggle ('transparent_item', this.visible && this.transparent);
    }

    SetVisible (visible, recurse)
    {
        if (this.visible === visible) {
            return;
        }
        this.visible = visible;
        if (this.visible) {
            this.showHideButton.SetImage ('visible');
        } else {
            this.showHideButton.SetImage ('hidden');
        }
        this.UpdateStateIcon ();
        if (recurse === NavigatorItemRecurse.Parents) {
            if (this.parent instanceof NodeItem) {
                let parentIsVisible = this.parent.CalculateIsVisible ();
                this.parent.SetVisible (parentIsVisible, NavigatorItemRecurse.Parents);
            }
        }
    }
}

export class NodeItem extends TreeViewGroupButtonItem
{
    constructor (name, nodeId, callbacks)
    {
        super (name, null);
        this.nodeId = nodeId;
        this.callbacks = callbacks;
        this.visible = true;

        this.showHideButton = new TreeViewButton ('visible');
        this.showHideButton.OnClick (() => {
            this.callbacks.onShowHide (nodeId);
        });
        this.AppendButton (this.showHideButton);

        if (IsDefined (this.callbacks.onSelected)) {
            this.SetRowClickHandler ((ev) => {
                this.callbacks.onSelected (nodeId, ev);
            });
            this.OnDoubleClick (() => {
                this.callbacks.onFitToWindow (nodeId);
            });
        }
        if (IsDefined (this.callbacks.onContextMenu)) {
            this.OnContextMenu ((ev) => {
                this.callbacks.onContextMenu (nodeId, ev);
            });
        }
    }

    GetNodeId ()
    {
        return this.nodeId;
    }

    IsVisible ()
    {
        return this.visible;
    }

    CalculateIsVisible ()
    {
        let isVisible = false;
        for (let child of this.children) {
            if (child instanceof NodeItem || child instanceof MeshItem) {
                if (child.IsVisible ()) {
                    isVisible = true;
                    break;
                }
            }
        }
        return isVisible;
    }

    SetVisible (visible, recurse)
    {
        if (this.visible === visible) {
            return;
        }
        this.visible = visible;
        if (this.visible) {
            this.showHideButton.SetImage ('visible');
        } else {
            this.showHideButton.SetImage ('hidden');
        }
        this.mainElement.classList.toggle ('hidden_item', !this.visible);
        if (IsDefined (this.callbacks.onVisibilityChanged)) {
            this.callbacks.onVisibilityChanged (this.visible);
        }
        if (recurse === NavigatorItemRecurse.Children || recurse === NavigatorItemRecurse.All) {
            for (let child of this.children) {
                if (child instanceof NodeItem || child instanceof MeshItem) {
                    child.SetVisible (this.visible, NavigatorItemRecurse.Children);
                }
            }
        }
        if (recurse === NavigatorItemRecurse.Parents || recurse === NavigatorItemRecurse.All) {
            if (this.parent instanceof NodeItem) {
                let parentIsVisible = this.parent.CalculateIsVisible ();
                this.parent.SetVisible (parentIsVisible, NavigatorItemRecurse.Parents);
            }
        }
    }

    EnumerateMeshItems (processor)
    {
        for (let child of this.children) {
            if (child instanceof NodeItem) {
                child.EnumerateMeshItems (processor);
            } else if (child instanceof MeshItem) {
                processor (child);
            }
        }
    }
}
