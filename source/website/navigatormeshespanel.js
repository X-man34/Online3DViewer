import { MeshInstanceId } from '../engine/model/meshinstance.js';
import { AddDiv, AddDomElement, CreateDiv, ShowDomElement, ClearDomElement, InsertDomElementBefore, SetDomElementHeight, GetDomElementOuterHeight } from '../engine/viewer/domutils.js';
import { CalculatePopupPositionToElementBottomRight, ShowListPopup } from './dialogs.js';
import { MeshItem, NavigatorItemRecurse, NodeItem } from './navigatoritems.js';
import { NavigatorPanel, NavigatorPopupButton } from './navigatorpanel.js';
import { AddSvgIconElement, GetMaterialName, GetMeshName, GetNodeName, SetSvgIconImageElement } from './utils.js';
import { Loc, FLoc } from '../engine/core/localization.js';

const MeshesPanelMode =
{
    Simple : 0,
    TreeView : 1
};

class NavigatorMaterialsPopupButton extends NavigatorPopupButton
{
    constructor (parentDiv)
    {
        super (parentDiv);
        this.materialInfoArray = null;
    }

    Update (materialInfoArray)
    {
        this.materialInfoArray = materialInfoArray;
        if (this.materialInfoArray === null) {
            return;
        }

        let materialsText = FLoc ('Materials ({0})', this.materialInfoArray.length);
        this.buttonText.innerHTML = materialsText;
    }

    OnButtonClick ()
    {
        if (this.materialInfoArray === null) {
            return;
        }

        let materialItems = [];
        for (let i = 0; i < this.materialInfoArray.length; i++) {
            let usedMaterial = this.materialInfoArray[i];
            materialItems.push ({
                name : GetMaterialName (usedMaterial.name),
                color : usedMaterial.color
            });
        }

        if (materialItems.length === 0) {
            return;
        }

        this.popup = ShowListPopup (materialItems, {
            calculatePosition : (contentDiv) => {
                return CalculatePopupPositionToElementBottomRight (this.button, contentDiv);
            },
            onClick : (index) => {
                let usedMaterial = this.materialInfoArray[index];
                this.callbacks.onMaterialSelected (usedMaterial.index);
            }
        });
    }
}

export class NavigatorMeshesPanel extends NavigatorPanel
{
    constructor (parentDiv)
    {
        super (parentDiv);

        this.callbacks = null;
        this.nodeIdToItem = new Map ();
        this.meshInstanceIdToItem = new Map ();
        this.rootItem = null;
        this.mode = MeshesPanelMode.Simple;
        this.filterText = '';

        this.treeView.AddClass ('tight');

        ClearDomElement (this.titleDiv);
        this.titleDiv.removeAttribute ('title');
        this.titleDiv.classList.add ('ov_parts_search');
        AddSvgIconElement (this.titleDiv, 'search', 'ov_parts_search_icon');
        this.searchInput = AddDomElement (this.titleDiv, 'input', 'ov_parts_search_input');
        this.searchInput.setAttribute ('type', 'text');
        this.searchInput.setAttribute ('placeholder', Loc ('Search parts'));
        this.searchInput.addEventListener ('input', () => {
            this.ApplyFilter (this.searchInput.value);
        });
        this.searchClear = AddSvgIconElement (this.titleDiv, 'close', 'ov_parts_search_clear');
        this.searchClear.addEventListener ('click', () => {
            this.searchInput.value = '';
            this.ApplyFilter ('');
        });
        ShowDomElement (this.searchClear, false);

        this.buttonsDiv = CreateDiv ('ov_navigator_buttons');
        InsertDomElementBefore (this.buttonsDiv, this.treeDiv);
        this.showAllIcon = null;

        this.popupDiv = AddDiv (this.panelDiv, 'ov_navigator_info_panel');
        this.materialsButton = new NavigatorMaterialsPopupButton (this.popupDiv);
    }

    GetName ()
    {
        return Loc ('Parts');
    }

    GetIcon ()
    {
        return 'meshes';
    }

    Resize ()
    {
        let titleHeight = GetDomElementOuterHeight (this.titleDiv);
        let buttonsHeight = GetDomElementOuterHeight (this.buttonsDiv);
        let popupHeight = GetDomElementOuterHeight (this.popupDiv);
        let height = this.parentDiv.offsetHeight;
        SetDomElementHeight (this.treeDiv, height - titleHeight - buttonsHeight - popupHeight);
    }

    Clear ()
    {
        this.ClearMeshTree ();
        ClearDomElement (this.buttonsDiv);
        this.searchInput.value = '';
        this.filterText = '';
        ShowDomElement (this.searchClear, false);
    }

    ClearMeshTree ()
    {
        super.Clear ();
        this.materialsButton.Clear ();
        this.nodeIdToItem = new Map ();
        this.meshInstanceIdToItem = new Map ();
        this.rootItem = null;
    }

    Init (callbacks)
    {
        super.Init (callbacks);
        this.materialsButton.Init ({
            onMeshHover : (meshInstanceId) => {
                this.callbacks.onMeshTemporarySelected (meshInstanceId);
            },
            onMeshSelected : (meshInstanceId) => {
                this.callbacks.onMeshSelected (meshInstanceId);
            },
            onMaterialSelected : (materialIndex) => {
                this.callbacks.onMaterialSelected (materialIndex);
            }
        });
    }

    Fill (importResult)
    {
        super.Fill (importResult);

        const rootNode = importResult.model.GetRootNode ();
        let isHierarchical = false;
        for (let childNode of rootNode.GetChildNodes ()) {
            if (childNode.ChildNodeCount () > 0 || childNode.MeshIndexCount () > 1) {
                isHierarchical = true;
                break;
            }
        }
        this.mode = isHierarchical ? MeshesPanelMode.TreeView : MeshesPanelMode.Simple;

        this.FillButtons ();
        this.FillMeshTree (importResult.model);
        this.Resize ();
    }

    FillButtons ()
    {
        let AddButton = (name, icon, className, onClick) => {
            let buttonDiv = AddDiv (this.buttonsDiv, 'ov_navigator_button');
            buttonDiv.setAttribute ('title', name);
            if (className) {
                buttonDiv.classList.add (className);
            }
            let iconDiv = AddSvgIconElement (buttonDiv, icon);
            buttonDiv.addEventListener ('click', onClick);
            return iconDiv;
        };

        ClearDomElement (this.buttonsDiv);
        if (this.mode === MeshesPanelMode.TreeView) {
            AddButton (Loc ('Expand all'), 'expand', null, () => {
                this.rootItem.ExpandAll (true);
            });
            AddButton (Loc ('Collapse all'), 'collapse', null, () => {
                this.rootItem.ExpandAll (false);
            });
        }
        AddButton (Loc ('Zoom to fit'), 'fit', 'right', () => {
            this.callbacks.onNodeFitToWindow (this.rootItem.GetNodeId ());
        });
        this.showAllIcon = AddButton (Loc ('Show or hide all'), 'visible', 'right', () => {
            this.callbacks.onNodeShowHide (this.rootItem.GetNodeId ());
        });
    }

    // Shows only the parts whose name contains the text, with the groups that hold them.
    ApplyFilter (text)
    {
        function FilterItem (item, filter)
        {
            let selfMatches = (filter.length === 0 || (item.name !== null && item.name.toLowerCase ().indexOf (filter) !== -1));
            if (item instanceof NodeItem) {
                let anyChildMatches = false;
                for (let child of item.GetChildren ()) {
                    if (FilterItem (child, selfMatches ? '' : filter)) {
                        anyChildMatches = true;
                    }
                }
                let visible = selfMatches || anyChildMatches;
                item.SetFilteredOut (!visible);
                if (filter.length > 0 && anyChildMatches) {
                    item.ShowChildren (true);
                }
                return visible;
            }
            item.SetFilteredOut (!selfMatches);
            return selfMatches;
        }

        this.filterText = text.trim ().toLowerCase ();
        ShowDomElement (this.searchClear, text.length > 0);
        if (this.rootItem === null) {
            return;
        }
        for (let child of this.rootItem.GetChildren ()) {
            FilterItem (child, this.filterText);
        }
    }

    FillMeshTree (model)
    {
        function AddMeshToNodeTree (panel, node, mesh, meshIndex, parentItem)
        {
            let meshName = GetMeshName (node.GetName (), mesh.GetName ());
            let meshInstanceId = new MeshInstanceId (node.GetId (), meshIndex);
            let meshItem = new MeshItem (meshName, 'tree_mesh', meshInstanceId, {
                onShowHide : (selectedMeshId) => {
                    panel.callbacks.onMeshShowHide (selectedMeshId);
                },
                onFitToWindow : (selectedMeshId) => {
                    panel.callbacks.onMeshFitToWindow (selectedMeshId);
                },
                onSelected : (selectedMeshId, ev) => {
                    panel.callbacks.onMeshSelected (selectedMeshId, ev);
                },
                onContextMenu : (selectedMeshId, ev) => {
                    panel.callbacks.onMeshContextMenu (selectedMeshId, ev);
                }
            });
            panel.meshInstanceIdToItem.set (meshInstanceId.GetKey (), meshItem);
            parentItem.AddChild (meshItem);
        }

        function CreateNodeItem (panel, node)
        {
            const nodeName = GetNodeName (node.GetName ());
            const nodeId = node.GetId ();
            let nodeItem = new NodeItem (nodeName, nodeId, {
                onShowHide : (selectedNodeId) => {
                    panel.callbacks.onNodeShowHide (selectedNodeId);
                },
                onFitToWindow : (selectedNodeId) => {
                    panel.callbacks.onNodeFitToWindow (selectedNodeId);
                },
                onSelected : (selectedNodeId, ev) => {
                    panel.callbacks.onNodeSelected (selectedNodeId, ev);
                },
                onContextMenu : (selectedNodeId, ev) => {
                    panel.callbacks.onNodeContextMenu (selectedNodeId, ev);
                }
            });
            panel.nodeIdToItem.set (nodeId, nodeItem);
            return nodeItem;
        }

        function CreateDummyRootItem (panel, node)
        {
            const nodeId = node.GetId ();
            let rootItem = new NodeItem (null, nodeId, {
                onVisibilityChanged : (isVisible) => {
                    if (panel.showAllIcon !== null) {
                        SetSvgIconImageElement (panel.showAllIcon, isVisible ? 'visible' : 'hidden');
                    }
                }
            });
            rootItem.Show (false);
            rootItem.ShowChildren (true);
            panel.treeView.AddChild (rootItem);
            panel.nodeIdToItem.set (nodeId, rootItem);
            return rootItem;
        }

        function AddModelNodeToTree (panel, model, node, parentItem, mode)
        {
            let meshNodes = [];
            for (let childNode of node.GetChildNodes ()) {
                if (mode === MeshesPanelMode.TreeView) {
                    if (childNode.IsMeshNode ()) {
                        meshNodes.push (childNode);
                    } else {
                        let nodeItem = CreateNodeItem (panel, childNode);
                        parentItem.AddChild (nodeItem);
                        AddModelNodeToTree (panel, model, childNode, nodeItem, mode);
                    }
                } else {
                    AddModelNodeToTree (panel, model, childNode, parentItem, mode);
                }
            }
            for (let meshNode of meshNodes) {
                AddModelNodeToTree (panel, model, meshNode, parentItem, mode);
            }
            for (let meshIndex of node.GetMeshIndices ()) {
                let mesh = model.GetMesh (meshIndex);
                AddMeshToNodeTree (panel, node, mesh, meshIndex, parentItem);
            }
        }

        let rootNode = model.GetRootNode ();
        this.rootItem = CreateDummyRootItem (this, rootNode);
        AddModelNodeToTree (this, model, rootNode, this.rootItem, this.mode);
    }

    // A group row is shown as selected when every part in it is selected.
    UpdateNodeSelection ()
    {
        function UpdateNode (nodeItem)
        {
            let hasMesh = false;
            let allSelected = true;
            for (let child of nodeItem.GetChildren ()) {
                if (child instanceof NodeItem) {
                    let childState = UpdateNode (child);
                    hasMesh = hasMesh || childState.hasMesh;
                    allSelected = allSelected && (!childState.hasMesh || childState.allSelected);
                } else if (child instanceof MeshItem) {
                    hasMesh = true;
                    allSelected = allSelected && child.IsSelected ();
                }
            }
            let selected = hasMesh && allSelected;
            if (selected !== nodeItem.IsSelected ()) {
                nodeItem.SetSelected (selected, false);
            }
            return {
                hasMesh : hasMesh,
                allSelected : allSelected
            };
        }

        if (this.rootItem !== null) {
            UpdateNode (this.rootItem);
        }
    }

    UpdateMaterialList (materialInfoArray)
    {
        this.materialsButton.Update (materialInfoArray);
    }

    GetNodeItem (nodeId)
    {
        return this.nodeIdToItem.get (nodeId);
    }

    MeshItemCount ()
    {
        return this.meshInstanceIdToItem.size;
    }

    GetMeshItem (meshInstanceId)
    {
        return this.meshInstanceIdToItem.get (meshInstanceId.GetKey ());
    }

    EnumerateNodeItems (processor)
    {
        for (const nodeItem of this.nodeIdToItem.values ()) {
            if (!processor (nodeItem)) {
                break;
            }
        }
    }

    EnumerateMeshItems (processor)
    {
        for (const meshItem of this.meshInstanceIdToItem.values ()) {
            if (!processor (meshItem)) {
                break;
            }
        }
    }

    IsMeshVisible (meshInstanceId)
    {
        let meshItem = this.GetMeshItem (meshInstanceId);
        return meshItem.IsVisible ();
    }

    HasHiddenMesh ()
    {
        let hasHiddenMesh = false;
        this.EnumerateMeshItems ((meshItem) => {
            if (!meshItem.IsVisible ()) {
                hasHiddenMesh = true;
                return false;
            }
            return true;
        });
        return hasHiddenMesh;
    }

    ShowAllMeshes (show)
    {
        this.EnumerateNodeItems ((nodeItem) => {
            nodeItem.SetVisible (show, NavigatorItemRecurse.No);
            return true;
        });
        this.EnumerateMeshItems ((meshItem) => {
            meshItem.SetVisible (show, NavigatorItemRecurse.No);
            return true;
        });
    }

    ToggleNodeVisibility (nodeId)
    {
        let nodeItem = this.GetNodeItem (nodeId);
        nodeItem.SetVisible (!nodeItem.IsVisible (), NavigatorItemRecurse.All);
    }

    ToggleMeshVisibility (meshInstanceId)
    {
        let meshItem = this.GetMeshItem (meshInstanceId);
        meshItem.SetVisible (!meshItem.IsVisible (), NavigatorItemRecurse.Parents);
    }

    IsMeshIsolated (meshInstanceId)
    {
        let isIsolated = true;
        this.EnumerateMeshItems ((meshItem) => {
            if (!meshItem.GetMeshInstanceId ().IsEqual (meshInstanceId) && meshItem.IsVisible ()) {
                isIsolated = false;
                return false;
            }
            return true;
        });
        return isIsolated;
    }

    IsolateMesh (meshInstanceId)
    {
        this.ShowAllMeshes (false);
        this.ToggleMeshVisibility (meshInstanceId);
    }
}
