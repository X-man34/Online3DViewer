import { NavigatorMeshesPanel } from './navigatormeshespanel.js';
import { NavigatorItemRecurse } from './navigatoritems.js';
import { ViewHistory } from './viewhistory.js';

export const SelectionMode =
{
    Replace : 0,
    Toggle : 1,
    Add : 2
};

// Ctrl or Cmd toggles parts in the selection, Shift adds them, a plain click replaces it.
export function GetSelectionModeFromEvent (ev)
{
    if (ev === undefined || ev === null) {
        return SelectionMode.Replace;
    }
    if (ev.ctrlKey || ev.metaKey) {
        return SelectionMode.Toggle;
    }
    if (ev.shiftKey) {
        return SelectionMode.Add;
    }
    return SelectionMode.Replace;
}

// Owns the parts tree and the current selection.
export class Navigator
{
    constructor (partsDiv)
    {
        this.partsDiv = partsDiv;
        this.callbacks = null;
        this.selectedMeshes = new Map ();
        this.selectedMaterialIndex = null;
        this.tempSelectedMeshId = null;
        this.history = new ViewHistory (50);

        this.meshesPanel = new NavigatorMeshesPanel (this.partsDiv);
        this.meshesPanel.Show (true);
    }

    Init (callbacks)
    {
        this.callbacks = callbacks;

        this.meshesPanel.Init ({
            onMeshTemporarySelected : (meshInstanceId) => {
                this.tempSelectedMeshId = meshInstanceId;
                this.callbacks.onMeshSelectionChanged ();
            },
            onMeshSelected : (meshId, ev) => {
                this.SelectMeshes ([meshId], GetSelectionModeFromEvent (ev), false);
            },
            onMeshContextMenu : (meshId, ev) => {
                if (!this.IsMeshSelected (meshId)) {
                    this.SelectMeshes ([meshId], SelectionMode.Replace, false);
                }
                this.callbacks.onTreeContextMenu (ev);
            },
            onMeshShowHide : (meshId) => {
                this.ToggleMeshVisibility (meshId);
            },
            onMeshFitToWindow : (meshId) => {
                this.FitMeshToWindow (meshId);
            },
            onNodeSelected : (nodeId, ev) => {
                this.SelectMeshes (this.GetNodeMeshIds (nodeId), GetSelectionModeFromEvent (ev), false);
            },
            onNodeContextMenu : (nodeId, ev) => {
                let meshIds = this.GetNodeMeshIds (nodeId);
                let allSelected = meshIds.every ((meshId) => this.IsMeshSelected (meshId));
                if (!allSelected) {
                    this.SelectMeshes (meshIds, SelectionMode.Replace, false);
                }
                this.callbacks.onTreeContextMenu (ev);
            },
            onNodeShowHide : (nodeId) => {
                this.ToggleNodeVisibility (nodeId);
            },
            onNodeFitToWindow : (nodeId) => {
                this.FitNodeToWindow (nodeId);
            },
            onMaterialSelected : (materialIndex) => {
                this.SelectMaterial (materialIndex);
            },
            onViewTypeChanged : () => {
                this.ClearSelection ();
            }
        });
    }

    Resize ()
    {
        this.meshesPanel.Resize ();
    }

    FillTree (importResult)
    {
        this.meshesPanel.Fill (importResult);
        this.OnSelectionChanged ();
    }

    GetMeshItem (meshInstanceId)
    {
        return this.meshesPanel.GetMeshItem (meshInstanceId);
    }

    MeshItemCount ()
    {
        return this.meshesPanel.MeshItemCount ();
    }

    IsMeshVisible (meshInstanceId)
    {
        return this.meshesPanel.IsMeshVisible (meshInstanceId);
    }

    HasHiddenMesh ()
    {
        return this.meshesPanel.HasHiddenMesh ();
    }

    ShowAllMeshes (show)
    {
        this.SaveHistory ();
        this.meshesPanel.ShowAllMeshes (show);
        this.callbacks.onMeshVisibilityChanged ();
    }

    ToggleNodeVisibility (nodeId)
    {
        this.SaveHistory ();
        this.meshesPanel.ToggleNodeVisibility (nodeId);
        this.callbacks.onMeshVisibilityChanged ();
    }

    ToggleMeshVisibility (meshInstanceId)
    {
        this.SaveHistory ();
        this.meshesPanel.ToggleMeshVisibility (meshInstanceId);
        this.callbacks.onMeshVisibilityChanged ();
    }

    IsMeshIsolated (meshInstanceId)
    {
        return this.meshesPanel.IsMeshIsolated (meshInstanceId);
    }

    IsolateMesh (meshInstanceId)
    {
        this.SaveHistory ();
        this.meshesPanel.IsolateMesh (meshInstanceId);
        this.callbacks.onMeshVisibilityChanged ();
    }

    SetMeshesVisible (meshIds, visible)
    {
        this.SaveHistory ();
        for (let meshId of meshIds) {
            this.meshesPanel.GetMeshItem (meshId).SetVisible (visible, NavigatorItemRecurse.Parents);
        }
        this.callbacks.onMeshVisibilityChanged ();
    }

    IsolateMeshes (meshIds)
    {
        this.SaveHistory ();
        this.meshesPanel.ShowAllMeshes (false);
        for (let meshId of meshIds) {
            this.meshesPanel.GetMeshItem (meshId).SetVisible (true, NavigatorItemRecurse.Parents);
        }
        this.callbacks.onMeshVisibilityChanged ();
    }

    IsMeshTransparent (meshInstanceId)
    {
        return this.meshesPanel.GetMeshItem (meshInstanceId).IsTransparent ();
    }

    SetMeshesTransparent (meshIds, transparent)
    {
        this.SaveHistory ();
        for (let meshId of meshIds) {
            this.meshesPanel.GetMeshItem (meshId).SetTransparent (transparent);
        }
        this.callbacks.onMeshVisibilityChanged ();
    }

    // Shows every part, solid, as it was when the model loaded.
    ResetDisplayState ()
    {
        this.SaveHistory ();
        this.meshesPanel.ShowAllMeshes (true);
        this.meshesPanel.EnumerateMeshItems ((meshItem) => {
            meshItem.SetTransparent (false);
            return true;
        });
        this.callbacks.onMeshVisibilityChanged ();
    }

    GetDisplayStateSnapshot ()
    {
        let snapshot = new Map ();
        this.meshesPanel.EnumerateMeshItems ((meshItem) => {
            snapshot.set (meshItem.GetMeshInstanceId ().GetKey (), {
                visible : meshItem.IsVisible (),
                transparent : meshItem.IsTransparent ()
            });
            return true;
        });
        return snapshot;
    }

    RestoreDisplayStateSnapshot (snapshot)
    {
        this.meshesPanel.EnumerateMeshItems ((meshItem) => {
            let state = snapshot.get (meshItem.GetMeshInstanceId ().GetKey ());
            if (state !== undefined) {
                meshItem.SetVisible (state.visible, NavigatorItemRecurse.Parents);
                meshItem.SetTransparent (state.transparent);
            }
            return true;
        });
        this.callbacks.onMeshVisibilityChanged ();
    }

    SaveHistory ()
    {
        this.history.Push (this.GetDisplayStateSnapshot ());
    }

    Undo ()
    {
        let snapshot = this.history.Undo (this.GetDisplayStateSnapshot ());
        if (snapshot === null) {
            return false;
        }
        this.RestoreDisplayStateSnapshot (snapshot);
        return true;
    }

    Redo ()
    {
        let snapshot = this.history.Redo (this.GetDisplayStateSnapshot ());
        if (snapshot === null) {
            return false;
        }
        this.RestoreDisplayStateSnapshot (snapshot);
        return true;
    }

    AreOnlyMeshesVisible (meshIds)
    {
        let keys = new Set (meshIds.map ((meshId) => meshId.GetKey ()));
        let result = true;
        this.meshesPanel.EnumerateMeshItems ((meshItem) => {
            let key = meshItem.GetMeshInstanceId ().GetKey ();
            if (meshItem.IsVisible () !== keys.has (key)) {
                result = false;
                return false;
            }
            return true;
        });
        return result;
    }

    FitMeshesToWindow (meshIds)
    {
        this.callbacks.fitMeshesToWindow (new Set (meshIds));
    }

    GetNodeMeshIds (nodeId)
    {
        let meshIds = [];
        let nodeItem = this.meshesPanel.GetNodeItem (nodeId);
        nodeItem.EnumerateMeshItems ((meshItem) => {
            meshIds.push (meshItem.GetMeshInstanceId ());
        });
        return meshIds;
    }

    // The meshes to draw with a highlight: the selection, or a mesh hovered in a list.
    IsMeshHighlighted (meshInstanceId)
    {
        if (this.tempSelectedMeshId !== null) {
            return this.tempSelectedMeshId.IsEqual (meshInstanceId);
        }
        return this.IsMeshSelected (meshInstanceId);
    }

    IsMeshSelected (meshInstanceId)
    {
        return this.selectedMeshes.has (meshInstanceId.GetKey ());
    }

    GetSelectedMeshIds ()
    {
        return Array.from (this.selectedMeshes.values ());
    }

    GetSelectedMaterialIndex ()
    {
        return this.selectedMaterialIndex;
    }

    HasSelection ()
    {
        return this.selectedMeshes.size > 0 || this.selectedMaterialIndex !== null;
    }

    SelectMeshes (meshIds, mode, scrollIntoView)
    {
        let newSelection = new Map ();
        if (mode !== SelectionMode.Replace) {
            newSelection = new Map (this.selectedMeshes);
        }
        if (mode === SelectionMode.Toggle) {
            let allSelected = meshIds.length > 0 && meshIds.every ((meshId) => newSelection.has (meshId.GetKey ()));
            for (let meshId of meshIds) {
                if (allSelected) {
                    newSelection.delete (meshId.GetKey ());
                } else {
                    newSelection.set (meshId.GetKey (), meshId);
                }
            }
        } else {
            for (let meshId of meshIds) {
                newSelection.set (meshId.GetKey (), meshId);
            }
        }

        for (let [key, meshId] of this.selectedMeshes) {
            if (!newSelection.has (key)) {
                this.meshesPanel.GetMeshItem (meshId).SetSelected (false, false);
            }
        }
        let lastNewMeshId = null;
        for (let [key, meshId] of newSelection) {
            if (!this.selectedMeshes.has (key)) {
                this.meshesPanel.GetMeshItem (meshId).SetSelected (true, false);
                lastNewMeshId = meshId;
            }
        }
        if (scrollIntoView && lastNewMeshId !== null) {
            this.meshesPanel.GetMeshItem (lastNewMeshId).SetSelected (true, true);
        }

        this.selectedMeshes = newSelection;
        this.selectedMaterialIndex = null;
        this.tempSelectedMeshId = null;
        this.meshesPanel.UpdateNodeSelection ();
        this.OnSelectionChanged ();
    }

    SelectMaterial (materialIndex)
    {
        this.SelectMeshes ([], SelectionMode.Replace, false);
        this.selectedMaterialIndex = materialIndex;
        this.OnSelectionChanged ();
    }

    ClearSelection ()
    {
        if (!this.HasSelection () && this.tempSelectedMeshId === null) {
            return;
        }
        this.SelectMeshes ([], SelectionMode.Replace, false);
    }

    OnSelectionChanged ()
    {
        this.UpdatePanels ();
        this.callbacks.onSelectionChanged ();
        this.callbacks.onMeshSelectionChanged ();
    }

    UpdatePanels ()
    {
        let meshInstanceId = null;
        if (this.selectedMeshes.size === 1) {
            meshInstanceId = this.GetSelectedMeshIds ()[0];
        }
        let usedByMaterials = this.callbacks.getMaterialsForMesh (meshInstanceId);
        this.meshesPanel.UpdateMaterialList (usedByMaterials);
    }

    FitNodeToWindow (nodeId)
    {
        let meshInstanceIdSet = new Set ();
        let nodeItem = this.meshesPanel.GetNodeItem (nodeId);
        nodeItem.EnumerateMeshItems ((meshItem) => {
            meshInstanceIdSet.add (meshItem.GetMeshInstanceId ());
        });
        this.callbacks.fitMeshesToWindow (meshInstanceIdSet);
    }

    FitMeshToWindow (meshInstanceId)
    {
        this.callbacks.fitMeshToWindow (meshInstanceId);
    }

    Clear ()
    {
        this.meshesPanel.Clear ();
        this.history.Clear ();
        this.selectedMeshes = new Map ();
        this.selectedMaterialIndex = null;
        this.tempSelectedMeshId = null;
    }
}
