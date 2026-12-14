import { ExplodeController } from './explode.js';
import { GetFileExtension, TransformFileHostUrls } from '../engine/io/fileutils.js';
import { InputFilesFromFileObjects, InputFilesFromUrls } from '../engine/import/importerfiles.js';
import { ImportErrorCode, ImportSettings } from '../engine/import/importer.js';
import { NavigationMode, ProjectionMode } from '../engine/viewer/camera.js';
import { RGBColor } from '../engine/model/color.js';
import { DisplayMode, DisplayModeHasEdges, StandardView, Viewer } from '../engine/viewer/viewer.js';
import { AddDiv, AddDomElement, ShowDomElement, SetDomElementOuterHeight, CreateDomElement, GetDomElementOuterWidth, ClearDomElement } from '../engine/viewer/domutils.js';
import { FloatingPanelHost } from './floatingpanel.js';
import { NavigatorFilesPanel } from './navigatorfilespanel.js';
import { CallApi, GetModelLink } from './apiclient.js';
import { CalculatePopupPositionToScreen, ShowMessageDialog } from './dialogs.js';
import { HandleEvent } from './eventhandler.js';
import { HashHandler } from './hashhandler.js';
import { GetSelectionModeFromEvent, Navigator, SelectionLevel, SelectionMode } from './navigator.js';
import { CameraSettings, Settings, Theme } from './settings.js';
import { Sidebar } from './sidebar.js';
import { CreateDefaultSectionSettings, SectionViewPanel } from './sectionviewpanel.js';
import { ThemeHandler } from './themehandler.js';
import { ThreeModelLoaderUI } from './threemodelloaderui.js';
import { CloneSceneForDisplay, DownloadedFileCache, GetFileListKey, GetSceneGeometrySize, GetVersionedUrlKey, OpenedModelCache } from './modelcache.js';
import { IsGltfInputFiles } from '../engine/threejs/gltfloader.js';
import { FileSource } from '../engine/io/fileutils.js';
import { Toolbar } from './toolbar.js';
import { DownloadModel, ShowExportDialog } from './exportdialog.js';
import { ShowSnapshotDialog } from './snapshotdialog.js';
import { AddCopyButton, AddSvgIconElement, AddTextDiv, GetFilesFromDataTransfer, GetMaterialName, InstallTooltip, SetSvgIconImageElement } from './utils.js';
import { ShowMenu, ShowMenuBelowElement } from './menu.js';
import { ShowOpenUrlDialog } from './openurldialog.js';
import { ShowSharingDialog } from './sharingdialog.js';
import { ShowModelLinkDialog, ShowModelShareDialog } from './modelsharedialog.js';
import { ShowSignInDialog } from './signindialog.js';
import { GetDefaultMaterials, ReplaceDefaultMaterialsColor } from '../engine/model/modelutils.js';
import { Direction } from '../engine/geometry/geometry.js';
import { CookieGetBoolVal, CookieSetBoolVal } from './cookiehandler.js';
import { MeasureTool } from './measuretool.js';
import { CloseAllDialogs } from './dialog.js';
import { EnumeratePlugins, PluginType } from './pluginregistry.js';
import { EnvironmentSettings } from '../engine/viewer/shadingmodel.js';
import { SectionSettings } from '../engine/viewer/sectionmodel.js';
import { IntersectionMode } from '../engine/viewer/viewermodel.js';
import { Loc, FLoc } from '../engine/core/localization.js';

import * as THREE from 'three';

const WebsiteUIState =
{
    Undefined : 0,
    Intro : 1,
    Model : 2,
    Loading : 3
};

class WebsiteLayouter
{
    constructor (parameters, panelHost, viewer, measureTool)
    {
        this.parameters = parameters;
        this.panelHost = panelHost;
        this.viewer = viewer;
        this.measureTool = measureTool;
    }

    Init ()
    {
        this.Resize ();
    }

    // The 3D view always fills the window below the top bar, next to the tool rail.
    // Floating panels sit on top of it, so opening one never changes the view size.
    Resize ()
    {
        let windowWidth = window.innerWidth;
        let windowHeight = window.innerHeight;
        let headerHeight = this.parameters.headerDiv.offsetHeight;
        let railWidth = GetDomElementOuterWidth (this.parameters.toolRailDiv);

        let contentWidth = windowWidth - railWidth;
        let contentHeight = windowHeight - headerHeight;

        SetDomElementOuterHeight (this.parameters.mainDiv, contentHeight);
        SetDomElementOuterHeight (this.parameters.introDiv, contentHeight);
        this.viewer.Resize (contentWidth, contentHeight);

        this.panelHost.Resize ();
        this.measureTool.Resize ();
    }
}

class ComponentDragController
{
    constructor (viewer)
    {
        this.viewer = viewer;
        this.isActive = false;
        this.drag = null;
    }

    IsActive ()
    {
        return this.isActive;
    }

    SetActive (isActive)
    {
        this.isActive = isActive;
        if (!this.isActive) {
            this.drag = null;
        }
    }

    Reset ()
    {
        this.drag = null;
        this.viewer.ResetComponentTranslations ();
    }

    OnMouseDown (mouseCoordinates, button)
    {
        if (!this.isActive || button !== 1) {
            return false;
        }

        let intersection = this.viewer.GetMeshIntersectionUnderMouse (IntersectionMode.MeshOnly, mouseCoordinates);
        if (intersection === null) {
            return false;
        }

        let meshInstanceId = intersection.object.userData.originalMeshInstance.id;
        let dragPlane = new THREE.Plane ().setFromNormalAndCoplanarPoint (
            this.viewer.GetCameraViewDirection (),
            intersection.point
        );

        this.drag = {
            meshInstanceId : meshInstanceId,
            plane : dragPlane,
            startPoint : intersection.point.clone (),
            startTranslation : this.viewer.GetComponentTranslation (meshInstanceId)
        };
        return true;
    }

    OnMouseMove (mouseCoordinates)
    {
        if (this.drag === null) {
            return;
        }

        let ray = this.viewer.GetMouseRay (mouseCoordinates);
        let currentPoint = new THREE.Vector3 ();
        if (ray.intersectPlane (this.drag.plane, currentPoint) === null) {
            return;
        }

        let translation = this.drag.startTranslation.clone ().add (
            currentPoint.sub (this.drag.startPoint)
        );
        this.viewer.SetComponentTranslation (this.drag.meshInstanceId, translation);
    }

    OnMouseUp ()
    {
        this.drag = null;
    }

    OnMouseLeave ()
    {
        this.drag = null;
    }
}

export class Website
{
    constructor (parameters)
    {
        this.parameters = parameters;
        this.settings = new Settings (Theme.Light);
        this.cameraSettings = new CameraSettings ();
        this.viewer = new Viewer ();
        this.measureTool = new MeasureTool (this.viewer, this.settings);
        this.componentDragController = new ComponentDragController (this.viewer);
        this.explodeController = new ExplodeController (this.viewer);
        this.explodeSlider = null;
        this.sectionSettings = new SectionSettings ();
        this.sectionViewPanel = null;
        this.sectionPreviousSettings = null;
        this.hashHandler = new HashHandler ();
        this.toolbar = new Toolbar (this.parameters.toolbarDiv);
        this.toolbarRight = new Toolbar (this.parameters.toolbarRightDiv);
        this.panelHost = new FloatingPanelHost (this.parameters.toolRailDiv, this.parameters.floatingPanelHostDiv);
        this.CreateFloatingPanels ();
        this.navigator = new Navigator (this.panelHost.GetPanel ('parts').GetBodyDiv ());
        let propertiesDiv = this.panelHost.GetPanel ('properties').GetBodyDiv ();
        this.sidebar = new Sidebar (AddDiv (propertiesDiv, 'ov_properties_details'), this.panelHost.GetPanel ('settings').GetBodyDiv (), this.settings);
        this.filesPanel = new NavigatorFilesPanel (AddDiv (propertiesDiv, 'ov_properties_files'));
        this.filesPanel.Show (true);
        this.modelLoaderUI = new ThreeModelLoaderUI ();
        this.openedModelCache = new OpenedModelCache ();
        this.isPreparingModelLoad = false;
        this.downloadedFileCache = new DownloadedFileCache ();
        this.themeHandler = new ThemeHandler ();
        this.highlightColor = new RGBColor (142, 201, 240);
        this.outlineColor = new RGBColor (51, 147, 189);
        this.selectionChipDiv = AddDiv (this.parameters.mainDiv, 'ov_selection_chip');
        this.hoverLabelDiv = AddDiv (this.parameters.mainDiv, 'ov_hover_label');
        this.hoverTimer = null;
        ShowDomElement (this.selectionChipDiv, false);
        ShowDomElement (this.hoverLabelDiv, false);
        this.uiState = WebsiteUIState.Undefined;
        this.layouter = new WebsiteLayouter (this.parameters, this.panelHost, this.viewer, this.measureTool);
        this.model = null;
        this.account = null;
        this.accountPromise = null;
        this.accountDiv = null;
        this.copyLinkButton = null;
        this.libraryModel = null;
    }

    Load ()
    {
        this.settings.LoadFromCookies ();
        this.cameraSettings.LoadFromCookies ();

        this.SwitchTheme (this.settings.themeId, false);
        HandleEvent ('theme_on_load', this.settings.themeId === Theme.Light ? 'light' : 'dark');

        EnumeratePlugins (PluginType.Header, (plugin) => {
            plugin.registerButtons ({
                createHeaderButton : (icon, title, link) => {
                    this.CreateHeaderButton (icon, title, link);
                }
            });
        });

        this.InitViewer ();
        this.InitToolbar ();
        this.InitDragAndDrop ();
        this.InitSidebar ();
        this.InitNavigator ();
        this.InitCookieConsent ();
        this.InitAccount ();
        this.InitKeyboard ();
        this.UpdateModelLibrary ();

        this.viewer.SetMouseClickHandler (this.OnModelClicked.bind (this));
        this.viewer.SetMouseMoveHandler (this.OnModelMouseMoved.bind (this));
        this.viewer.SetMouseDragHandler ({
            onMouseDown : this.OnModelDragMouseDown.bind (this),
            onMouseMove : this.OnModelDragMouseMove.bind (this),
            onMouseUp : this.OnModelDragMouseUp.bind (this),
            onMouseLeave : this.OnModelDragMouseLeave.bind (this)
        });
        this.viewer.SetContextMenuHandler (this.OnModelContextMenu.bind (this));

        this.layouter.Init ();
        this.SetUIState (WebsiteUIState.Intro);

        this.hashHandler.SetEventListener (this.OnHashChange.bind (this));
        this.InitHistoryNavigation ();
        if (!this.LoadModelFromQueryParameters ()) {
            this.OnHashChange ();
        }

        window.addEventListener ('resize', () => {
			this.layouter.Resize ();
		});
    }

    // The logo goes back to the model library without reloading the page, so models opened in
    // this visit stay in memory. The browser's back button works the same way.
    InitHistoryNavigation ()
    {
        let logo = document.querySelector ('.ov_topbar_logo');
        if (logo !== null) {
            logo.addEventListener ('click', (ev) => {
                if (ev.button !== 0 || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey) {
                    return;
                }
                ev.preventDefault ();
                this.ShowModelLibrary (true);
            });
        }
        window.addEventListener ('popstate', () => {
            if (this.LoadModelFromQueryParameters ()) {
                return;
            }
            // A change of the hash is handled by the hash handler.
            if (this.hashHandler.HasHash ()) {
                return;
            }
            this.ShowModelLibrary (false);
        });
    }

    ShowModelLibrary (addHistoryEntry)
    {
        if (this.IsLoadingModel ()) {
            return;
        }
        if (addHistoryEntry && (window.location.search.length > 0 || window.location.hash.length > 0)) {
            window.history.pushState (null, '', window.location.pathname);
        }
        this.ClearModel ();
        this.SetUIState (WebsiteUIState.Intro);
    }

    IsLoadingModel ()
    {
        return this.isPreparingModelLoad || this.modelLoaderUI.InProgress ();
    }

    HasLoadedModel ()
    {
        return this.model !== null;
    }

    SetUIState (uiState)
    {
        function ShowOnlyOnModelElements (show)
        {
            let root = document.querySelector (':root');
            root.style.setProperty ('--ov_only_on_model_display', show ? 'inherit' : 'none');
        }

        if (this.uiState === uiState) {
            return;
        }

        this.uiState = uiState;
        if (this.uiState === WebsiteUIState.Intro) {
            ShowDomElement (this.parameters.introDiv, true);
            ShowDomElement (this.parameters.headerDiv, true);
            ShowDomElement (this.parameters.mainDiv, false);
            ShowOnlyOnModelElements (false);
        } else if (this.uiState === WebsiteUIState.Model) {
            ShowDomElement (this.parameters.introDiv, false);
            ShowDomElement (this.parameters.headerDiv, true);
            ShowDomElement (this.parameters.mainDiv, true);
            ShowOnlyOnModelElements (true);
        } else if (this.uiState === WebsiteUIState.Loading) {
            ShowDomElement (this.parameters.introDiv, false);
            ShowDomElement (this.parameters.headerDiv, true);
            ShowDomElement (this.parameters.mainDiv, false);
            ShowOnlyOnModelElements (false);
        }

        this.layouter.Resize ();
    }

    ClearModel ()
    {
        CloseAllDialogs ();

        this.model = null;
        this.SetLibraryModel (null);
        this.viewer.Clear ();

        this.parameters.fileNameDiv.innerHTML = '';

        this.panelHost.Close ();
        this.HideHoverLabel ();
        ShowDomElement (this.selectionChipDiv, false);
        this.navigator.Clear ();
        this.sidebar.Clear ();
        this.filesPanel.Clear ();

        this.measureTool.SetActive (false);
        this.SetComponentDragMode (false);
        this.viewer.ResetComponentTranslations ();
        this.ClearExplode ();
        this.UpdateMoveButton ();
        this.sectionSettings = new SectionSettings ();
        this.viewer.SetSectionSettings (this.sectionSettings);
        this.UpdateSectionButton ();
    }

    OnModelLoaded (importResult, threeObject)
    {
        this.model = importResult.model;
        this.parameters.fileNameDiv.innerHTML = importResult.mainFile;
        this.viewer.SetMainObject (threeObject);
        this.viewer.SetUpVector (Direction.Y, false);
        this.ResetSectionSettingsForModel ();
        this.navigator.FillTree (importResult);
        this.filesPanel.Fill (importResult);
        this.sidebar.UpdateControlsVisibility ();
        this.FitModelToWindow (true);
    }

    OnModelClicked (button, mouseCoordinates, ev)
    {
        if (button !== 1) {
            return;
        }

        if (this.measureTool.IsActive ()) {
            this.measureTool.Click (mouseCoordinates);
            return;
        }

        if (this.componentDragController.IsActive ()) {
            return;
        }

        let selectionMode = GetSelectionModeFromEvent (ev);
        let meshUserData = this.viewer.GetMeshUserDataUnderMouse (IntersectionMode.MeshAndLine, mouseCoordinates);
        if (meshUserData === null) {
            if (selectionMode === SelectionMode.Replace) {
                this.navigator.ClearSelection ();
            }
        } else {
            let level = this.GetClickSelectionLevel (ev);
            let meshIds = this.navigator.GetMeshIdsForLevel (meshUserData.originalMeshInstance.id, level);
            this.navigator.SelectMeshes (meshIds, selectionMode, true);
        }
    }

    // Alt+click picks at the other level, to get one part out of a subassembly or the reverse.
    GetClickSelectionLevel (ev)
    {
        let level = this.settings.selectionLevel;
        if (ev !== undefined && ev !== null && ev.altKey) {
            level = (level === SelectionLevel.Subassembly ? SelectionLevel.Part : SelectionLevel.Subassembly);
        }
        return level;
    }

    SetSelectionLevel (level)
    {
        this.settings.selectionLevel = level;
        this.settings.SaveToCookies ();
        SetSvgIconImageElement (this.selectionLevelButton.buttonImg, level === SelectionLevel.Subassembly ? 'select_assembly' : 'select_part');
        this.selectionLevelButton.SetTitle (level === SelectionLevel.Subassembly ? Loc ('Select subassemblies') : Loc ('Select parts'));
    }

    GetSelectionLevelItems ()
    {
        let level = this.settings.selectionLevel;
        return [
            {
                name : Loc ('Select subassemblies'),
                icon : 'select_assembly',
                checked : level === SelectionLevel.Subassembly,
                shortcut : level === SelectionLevel.Subassembly ? null : Loc ('Alt+click'),
                onClick : () => {
                    this.SetSelectionLevel (SelectionLevel.Subassembly);
                }
            },
            {
                name : Loc ('Select parts'),
                icon : 'select_part',
                checked : level === SelectionLevel.Part,
                shortcut : level === SelectionLevel.Part ? null : Loc ('Alt+click'),
                onClick : () => {
                    this.SetSelectionLevel (SelectionLevel.Part);
                }
            }
        ];
    }

    OnModelMouseMoved (mouseCoordinates)
    {
        if (this.measureTool.IsActive ()) {
            this.measureTool.MouseMove (mouseCoordinates);
            return;
        }
        this.HideHoverLabel ();
        if (this.navigator.MeshItemCount () < 2 || this.componentDragController.IsActive ()) {
            return;
        }
        // Wait until the mouse rests, so moving over a large model doesn't cast a ray on every move.
        this.hoverTimer = setTimeout (() => {
            this.hoverTimer = null;
            this.ShowHoverLabel (mouseCoordinates);
        }, 700);
    }

    ShowHoverLabel (mouseCoordinates)
    {
        let meshUserData = this.viewer.GetMeshUserDataUnderMouse (IntersectionMode.MeshOnly, mouseCoordinates);
        if (meshUserData === null) {
            return;
        }
        let name = this.navigator.GetNameForLevel (meshUserData.originalMeshInstance.id, this.settings.selectionLevel);
        if (name === null) {
            return;
        }
        this.hoverLabelDiv.innerHTML = '';
        this.hoverLabelDiv.textContent = name;
        ShowDomElement (this.hoverLabelDiv, true);
        let railWidth = GetDomElementOuterWidth (this.parameters.toolRailDiv);
        let left = railWidth + mouseCoordinates.x + 14;
        let maxLeft = window.innerWidth - this.hoverLabelDiv.offsetWidth - 8;
        this.hoverLabelDiv.style.left = Math.min (left, maxLeft) + 'px';
        this.hoverLabelDiv.style.top = (mouseCoordinates.y + 14) + 'px';
    }

    HideHoverLabel ()
    {
        if (this.hoverTimer !== null) {
            clearTimeout (this.hoverTimer);
            this.hoverTimer = null;
        }
        ShowDomElement (this.hoverLabelDiv, false);
    }

    UpdateSelectionChip ()
    {
        let meshIds = this.navigator.GetSelectedMeshIds ();
        let materialIndex = this.navigator.GetSelectedMaterialIndex ();
        let text = null;
        if (meshIds.length > 0) {
            text = this.navigator.GetSelectionName ();
            if (text === null) {
                text = FLoc ('{0} parts selected', meshIds.length);
            } else if (meshIds.length > 1) {
                text = FLoc ('{0} ({1} parts)', text, meshIds.length);
            }
        } else if (materialIndex !== null && this.model !== null) {
            text = GetMaterialName (this.model.GetMaterial (materialIndex).name);
        }
        if (text === null) {
            ShowDomElement (this.selectionChipDiv, false);
            return;
        }
        this.selectionChipDiv.textContent = text;
        ShowDomElement (this.selectionChipDiv, true);
    }

    OnSelectionChanged ()
    {
        if (this.model === null) {
            return;
        }
        let meshIds = this.navigator.GetSelectedMeshIds ();
        let materialIndex = this.navigator.GetSelectedMaterialIndex ();
        if (meshIds.length === 1) {
            let materials = this.GetMaterialsForMesh (meshIds[0]).map ((info) => this.model.GetMaterial (info.index));
            this.sidebar.AddObject3DProperties (this.model, this.model.GetMeshInstance (meshIds[0]), materials);
        } else if (materialIndex !== null) {
            this.sidebar.AddMaterialProperties (this.model.GetMaterial (materialIndex));
        } else {
            this.sidebar.AddObject3DProperties (this.model, this.model, null);
        }
        this.UpdateSelectionChip ();
    }

    GetMaterialsForMesh (meshInstanceId)
    {
        function GetMeshUserDataArray (viewer, meshInstanceId)
        {
            let userDataArr = [];
            viewer.EnumerateMeshesAndLinesUserData ((meshUserData) => {
                if (meshUserData.originalMeshInstance.id.IsEqual (meshInstanceId)) {
                    userDataArr.push (meshUserData);
                }
            });
            return userDataArr;
        }

        function GetMaterialReferenceInfo (model, materialIndex)
        {
            const material = model.GetMaterial (materialIndex);
            return {
                index : materialIndex,
                name : material.name,
                color : material.color.Clone ()
            };
        }

        function GetMaterialsForMesh (viewer, model, meshInstanceId)
        {
            let usedMaterials = [];
            if (meshInstanceId === null) {
                for (let materialIndex = 0; materialIndex < model.MaterialCount (); materialIndex++) {
                    usedMaterials.push (GetMaterialReferenceInfo (model, materialIndex));
                }
            } else {
                let userDataArr = GetMeshUserDataArray (viewer, meshInstanceId);
                let addedMaterialIndices = new Set ();
                for (let userData of userDataArr) {
                    for (let materialIndex of userData.originalMaterials) {
                        if (addedMaterialIndices.has (materialIndex)) {
                            continue;
                        }
                        usedMaterials.push (GetMaterialReferenceInfo (model, materialIndex));
                        addedMaterialIndices.add (materialIndex);
                    }
                }
            }
            usedMaterials.sort ((a, b) => {
                return a.index - b.index;
            });
            return usedMaterials;
        }

        return GetMaterialsForMesh (this.viewer, this.model, meshInstanceId);
    }

    OnModelDragMouseDown (mouseCoordinates, button)
    {
        return this.componentDragController.OnMouseDown (mouseCoordinates, button);
    }

    OnModelDragMouseMove (mouseCoordinates)
    {
        this.componentDragController.OnMouseMove (mouseCoordinates);
    }

    OnModelDragMouseUp ()
    {
        this.componentDragController.OnMouseUp ();
        this.UpdateMoveButton ();
    }

    OnModelDragMouseLeave ()
    {
        this.componentDragController.OnMouseLeave ();
    }

    OnModelContextMenu (globalMouseCoordinates, mouseCoordinates)
    {
        if (this.measureTool.IsActive () || this.componentDragController.IsActive ()) {
            return;
        }
        let meshUserData = this.viewer.GetMeshUserDataUnderMouse (IntersectionMode.MeshAndLine, mouseCoordinates);
        if (meshUserData === null) {
            this.ShowBackgroundContextMenu (globalMouseCoordinates);
            return;
        }
        let meshInstanceId = meshUserData.originalMeshInstance.id;
        if (!this.navigator.IsMeshSelected (meshInstanceId)) {
            this.navigator.SelectMeshes ([meshInstanceId], SelectionMode.Replace, true);
        }
        this.ShowSelectionContextMenu (globalMouseCoordinates);
    }

    ShowContextMenu (globalMouseCoordinates, items)
    {
        ShowMenu (items, (contentDiv) => {
            return CalculatePopupPositionToScreen (globalMouseCoordinates, contentDiv);
        });
    }

    ShowSelectionContextMenu (globalMouseCoordinates)
    {
        let meshIds = this.navigator.GetSelectedMeshIds ();
        if (meshIds.length === 0) {
            this.ShowBackgroundContextMenu (globalMouseCoordinates);
            return;
        }
        let items = [];
        items.push ({
            name : meshIds.length === 1 ? Loc ('Hide') : Loc ('Hide selected'),
            icon : 'hidden',
            shortcut : 'H',
            onClick : () => {
                this.navigator.SetMeshesVisible (meshIds, false);
            }
        });
        let allTransparent = meshIds.every ((meshId) => this.navigator.IsMeshTransparent (meshId));
        items.push ({
            name : allTransparent ? Loc ('Make solid') : Loc ('Make transparent'),
            icon : allTransparent ? 'tree_mesh' : 'transparent',
            shortcut : 'T',
            onClick : () => {
                this.navigator.SetMeshesTransparent (meshIds, !allTransparent);
            }
        });
        if (this.navigator.MeshItemCount () > 1) {
            let isIsolated = this.navigator.AreOnlyMeshesVisible (meshIds);
            items.push ({
                name : Loc ('Hide others'),
                icon : 'isolate',
                disabled : isIsolated,
                onClick : () => {
                    this.navigator.IsolateMeshes (meshIds);
                }
            });
        }
        items.push ({
            name : Loc ('Show all'),
            icon : 'visible',
            shortcut : 'Shift+H',
            disabled : !this.navigator.HasHiddenMesh (),
            onClick : () => {
                this.navigator.ShowAllMeshes (true);
            }
        });
        items.push ({ separator : true });
        items.push ({
            name : Loc ('Zoom to selection'),
            icon : 'fit',
            onClick : () => {
                this.navigator.FitMeshesToWindow (meshIds);
            }
        });
        items.push ({
            name : Loc ('Show in parts list'),
            icon : 'meshes',
            onClick : () => {
                this.panelHost.Open ('parts');
                this.navigator.GetMeshItem (meshIds[meshIds.length - 1]).SetSelected (true, true);
            }
        });
        items.push ({
            name : Loc ('Clear selection'),
            icon : 'close',
            shortcut : 'Esc',
            onClick : () => {
                this.navigator.ClearSelection ();
            }
        });
        this.ShowContextMenu (globalMouseCoordinates, items);
    }

    ShowBackgroundContextMenu (globalMouseCoordinates)
    {
        let items = [
            {
                name : Loc ('Show all'),
                icon : 'visible',
                shortcut : 'Shift+H',
                disabled : !this.navigator.HasHiddenMesh (),
                onClick : () => {
                    this.navigator.ShowAllMeshes (true);
                }
            },
            {
                name : Loc ('Zoom to fit'),
                icon : 'fit',
                shortcut : 'F',
                onClick : () => {
                    this.FitModelToWindow (false);
                }
            },
            { separator : true },
            {
                name : Loc ('Undo'),
                icon : 'undo',
                shortcut : 'Ctrl+Z',
                disabled : !this.navigator.history.CanUndo (),
                onClick : () => {
                    this.navigator.Undo ();
                }
            },
            {
                name : Loc ('Redo'),
                icon : 'redo',
                shortcut : 'Ctrl+Y',
                disabled : !this.navigator.history.CanRedo (),
                onClick : () => {
                    this.navigator.Redo ();
                }
            },
            { separator : true },
            ...this.GetStandardViewItems ()
        ];
        this.ShowContextMenu (globalMouseCoordinates, items);
    }

    OnHashChange ()
    {
        if (this.hashHandler.HasHash ()) {
            let urls = this.hashHandler.GetModelFilesFromHash ();
            if (urls === null) {
                return;
            }
            TransformFileHostUrls (urls);
            let importSettings = new ImportSettings ();
            importSettings.defaultLineColor = this.settings.defaultLineColor;
            importSettings.defaultColor = this.settings.defaultColor;
            let defaultColor = this.hashHandler.GetDefaultColorFromHash ();
            if (defaultColor !== null) {
                importSettings.defaultColor = defaultColor;
            }
            HandleEvent ('model_load_started', 'hash');
            this.LoadModelFromUrlList (urls, importSettings);
        } else {
            this.ClearModel ();
            this.SetUIState (WebsiteUIState.Intro);
        }
    }

    LoadModelFromQueryParameters ()
    {
        let queryParams = new URLSearchParams (window.location.search);
        let shareToken = queryParams.get ('share');
        if (shareToken) {
            this.LoadLibraryModel ('share/' + encodeURIComponent (shareToken), 'share');
            return true;
        }

        let modelParam = queryParams.get ('model');
        if (!modelParam) {
            return false;
        }

        if (modelParam.startsWith ('http://') || modelParam.startsWith ('https://')) {
            let urls = [this.GetModelUrlFromQueryParameter (modelParam)];
            let importSettings = new ImportSettings ();
            importSettings.defaultLineColor = this.settings.defaultLineColor;
            importSettings.defaultColor = this.settings.defaultColor;
            HandleEvent ('model_load_started', 'query');
            this.LoadModelFromUrlList (urls, importSettings);
        } else {
            this.LoadLibraryModelBySlug (modelParam, 'query');
        }
        return true;
    }

    LoadLibraryModelBySlug (slug, source)
    {
        this.LoadLibraryModel ('models/' + encodeURIComponent (slug) + '/open', source);
    }

    async LoadLibraryModel (apiPath, source)
    {
        let result = null;
        try {
            result = await CallApi ('GET', apiPath);
        } catch (error) {
            await this.ShowLibraryModelError (error, () => {
                this.LoadLibraryModel (apiPath, source);
            });
            return;
        }

        let importSettings = new ImportSettings ();
        importSettings.defaultLineColor = this.settings.defaultLineColor;
        importSettings.defaultColor = this.settings.defaultColor;
        HandleEvent ('model_load_started', source);
        this.LoadModelFromUrlList ([result.url], importSettings, result.model);
    }

    async ShowLibraryModelError (error, onRetry)
    {
        this.SetUIState (WebsiteUIState.Intro);

        // A private model opened by its name looks like a missing one until signing in.
        let canSignInHelp = [401, 403, 404].includes (error.status);
        let account = canSignInHelp ? await this.accountPromise : null;
        if (account === null || (error.status === 404 && account.user !== null)) {
            let message = error.status === 404 ? Loc ('This model doesn\'t exist, or you don\'t have access to it.') : error.message;
            ShowMessageDialog (Loc ('Can\'t open the model'), message, null);
            return;
        }

        let message = Loc ('Sign in to open this model.');
        if (error.status === 403 && account.user !== null) {
            message = FLoc ('You\'re signed in as {0}, and this model isn\'t shared with that address. Ask the owner for access, or sign in with another account.', account.user.email);
        } else if (error.status === 404) {
            message = Loc ('This model is private or doesn\'t exist. If it\'s shared with you, sign in to open it.');
        }
        this.ShowSignIn (message, onRetry);
    }

    InitAccount ()
    {
        let containerDiv = AddDiv (this.parameters.headerButtonsDiv, 'header_account');
        this.copyLinkButton = AddCopyButton (containerDiv, 'header_copy_link', Loc ('Copy link'), () => {
            return GetModelLink (this.libraryModel);
        });
        this.accountDiv = AddDiv (containerDiv, 'header_account_user');
        this.SetLibraryModel (null);
        this.UpdateAccount ();
    }

    // The library model is null when the opened model is not from the library.
    SetLibraryModel (libraryModel)
    {
        this.libraryModel = libraryModel;
        ShowDomElement (this.copyLinkButton, libraryModel !== null);
        this.layouter.Resize ();
    }

    UpdateAccount ()
    {
        // The account is null when the website runs without the server.
        this.accountPromise = CallApi ('GET', 'me').catch (() => null).then ((account) => {
            this.account = account;
            this.FillAccount ();
            return account;
        });
        return this.accountPromise;
    }

    FillAccount ()
    {
        function AddButton (parentDiv, text, onClick)
        {
            let button = AddDomElement (parentDiv, 'button', 'ov_account_button outline', text);
            button.addEventListener ('click', onClick);
        }

        ClearDomElement (this.accountDiv);
        if (this.account !== null) {
            let user = this.account.user;
            if (user === null) {
                AddButton (this.accountDiv, Loc ('Sign in'), () => {
                    this.ShowSignIn (null, () => {});
                });
            } else {
                AddTextDiv (this.accountDiv, 'only_full_width', user.email);
                if (user.isAdmin) {
                    AddDomElement (this.accountDiv, 'a', 'ov_account_button outline', Loc ('Manage models')).href = 'admin.html';
                }
                AddButton (this.accountDiv, Loc ('Sign out'), () => {
                    CallApi ('POST', 'auth/logout').then (async () => {
                        // Private models must not stay on this device after signing out.
                        this.openedModelCache.Clear ();
                        await this.downloadedFileCache.Clear ();
                        window.location.reload ();
                    }).catch ((error) => {
                        ShowMessageDialog (Loc ('Sign out failed'), error.message, null);
                    });
                });
            }
        }
        this.layouter.Resize ();
    }

    ShowSignIn (message, onSignedIn)
    {
        ShowSignInDialog (this.account, message, async () => {
            await this.UpdateAccount ();
            this.UpdateModelLibrary ();
            onSignedIn ();
        });
    }

    UpdateModelLibrary ()
    {
        CallApi ('GET', 'models').then ((library) => {
            this.FillModelLibrary (library.publicModels, library.privateModels);
        }).catch ((error) => {
            console.warn ('[ModelLibrary] panel hidden: ' + error.message);
            this.FillModelLibrary ([], []);
        });
    }

    FillModelLibrary (publicModels, privateModels)
    {
        let listDiv = this.parameters.modelLibraryListDiv;
        let addModels = (models) => {
            for (let model of models) {
                let itemDiv = AddTextDiv (listDiv, 'model_library_item', model.displayName);
                itemDiv.setAttribute ('title', model.displayName);
                itemDiv.addEventListener ('click', () => {
                    if (this.IsLoadingModel ()) {
                        return;
                    }
                    window.history.pushState (null, '', window.location.pathname + '?model=' + encodeURIComponent (model.slug));
                    this.LoadLibraryModelBySlug (model.slug, 'library');
                });
            }
        };

        ClearDomElement (listDiv);
        addModels (publicModels);
        if (privateModels.length > 0) {
            let isAdmin = this.account !== null && this.account.user !== null && this.account.user.isAdmin;
            AddDiv (listDiv, 'model_library_subtitle', isAdmin ? Loc ('Private') : Loc ('Shared with me'));
            addModels (privateModels);
        }

        let hasModels = publicModels.length > 0 || privateModels.length > 0;
        ShowDomElement (this.parameters.modelLibraryDiv, hasModels);
        this.parameters.introDiv.classList.toggle ('has_model_library', hasModels);
    }

    ShowSharing ()
    {
        if (this.libraryModel === null) {
            let importer = this.modelLoaderUI.GetImporter ();
            ShowSharingDialog (importer.GetFileList (), this.settings, this.viewer);
            return;
        }
        // Only the owner gets the id of the model.
        if (this.libraryModel.id === undefined) {
            ShowModelLinkDialog (this.libraryModel);
            return;
        }
        ShowModelShareDialog (this.libraryModel, (newModel) => {
            if (this.libraryModel !== null && this.libraryModel.id === newModel.id) {
                this.libraryModel = newModel;
            }
            this.UpdateModelLibrary ();
        });
    }

    GetModelUrlFromQueryParameter (modelUrl)
    {
        let isWindowsAbsolutePath = /^[a-zA-Z]:[\\/]/.test (modelUrl);
        let isUncPath = modelUrl.startsWith ('\\\\');
        if (isWindowsAbsolutePath || isUncPath) {
            return '../local-model?path=' + encodeURIComponent (modelUrl);
        }
        return modelUrl;
    }

    OpenFileBrowserDialog ()
    {
        this.parameters.fileInput.click ();
    }

    FitModelToWindow (onLoad)
    {
        let animation = !onLoad;
        let boundingSphere = this.viewer.GetBoundingSphere ((meshUserData) => {
            return this.navigator.IsMeshVisible (meshUserData.originalMeshInstance.id);
        });
        if (onLoad) {
            this.viewer.AdjustClippingPlanesToSphere (boundingSphere);
        }
        this.viewer.FitSphereToWindow (boundingSphere, animation);
    }

    FitMeshToWindow (meshInstanceId)
    {
        let boundingSphere = this.viewer.GetBoundingSphere ((meshUserData) => {
            return meshUserData.originalMeshInstance.id.IsEqual (meshInstanceId);
        });
        this.viewer.FitSphereToWindow (boundingSphere, true);
    }

    FitMeshesToWindow (meshInstanceIdSet)
    {
        let meshInstanceIdKeys = new Set ();
        for (let meshInstanceId of meshInstanceIdSet) {
            meshInstanceIdKeys.add (meshInstanceId.GetKey ());
        }
        let boundingSphere = this.viewer.GetBoundingSphere ((meshUserData) => {
            return meshInstanceIdKeys.has (meshUserData.originalMeshInstance.id.GetKey ());
        });
        this.viewer.FitSphereToWindow (boundingSphere, true);
    }

    UpdateMeshesVisibility ()
    {
        this.viewer.SetMeshesVisibility ((meshUserData) => {
            return this.navigator.IsMeshVisible (meshUserData.originalMeshInstance.id);
        });
        this.viewer.SetMeshesTransparency (0.25, (meshUserData) => {
            return this.navigator.IsMeshTransparent (meshUserData.originalMeshInstance.id);
        });
    }

    UpdateMeshesSelection ()
    {
        this.viewer.SetMeshesOutline (this.outlineColor, (meshUserData) => {
            return this.navigator.IsMeshHighlighted (meshUserData.originalMeshInstance.id);
        });
    }

    LoadModelFromUrlList (urls, settings, libraryModel = null)
    {
        let inputFiles = InputFilesFromUrls (urls);
        this.LoadModelFromInputFiles (inputFiles, settings, libraryModel);
        this.ClearHashIfNotOnlyUrlList (inputFiles);
    }

    LoadModelFromFileList (files)
    {
        let importSettings = new ImportSettings ();
        importSettings.defaultLineColor = this.settings.defaultLineColor;
        importSettings.defaultColor = this.settings.defaultColor;
        let inputFiles = InputFilesFromFileObjects (files);
        this.LoadModelFromInputFiles (inputFiles, importSettings);
        this.ClearHashIfNotOnlyUrlList (inputFiles);
    }

    // Models opened before in this visit are shown from memory. Library files downloaded before
    // are read from the browser's cache instead of downloading them again.
    async LoadModelFromInputFiles (files, settings, libraryModel = null, skipDownloadedFileCache = false)
    {
        if (this.IsLoadingModel ()) {
            return;
        }
        let isGltf = IsGltfInputFiles (files);
        let callbacks = this.CreateModelLoadCallbacks (files, settings, libraryModel, isGltf, new Set ());
        let opened = this.openedModelCache.Get (GetFileListKey (files));
        if (opened !== null && opened.scene !== null) {
            // A glTF model is shown from a copy of its kept scene, without parsing the file.
            callbacks.isFromMemory = true;
            callbacks.onStart ();
            callbacks.onFinish (opened.importResult, CloneSceneForDisplay (opened.scene), false);
            return;
        } else if (opened !== null) {
            callbacks.isFromMemory = true;
            ReplaceDefaultMaterialsColor (opened.importResult.model, settings.defaultColor, settings.defaultLineColor);
            this.modelLoaderUI.LoadImportResult (opened.fileList, opened.importResult, callbacks);
            return;
        }
        if (!skipDownloadedFileCache && this.downloadedFileCache.IsAvailable () && files.some ((file) => file.source === FileSource.Url)) {
            this.SetUIState (WebsiteUIState.Loading);
            this.isPreparingModelLoad = true;
            try {
                callbacks.keysFromDisk = await this.downloadedFileCache.FillInputFiles (files);
            } finally {
                this.isPreparingModelLoad = false;
            }
        }
        this.modelLoaderUI.LoadModel (files, settings, callbacks);
    }

    // Keeps what was loaded, for the next time the same model is opened.
    StoreLoadedModel (inputFiles, importResult, gltfScene, mainFileWasSelected, keysFromDisk)
    {
        let isGltf = (gltfScene !== null);
        let importer = this.modelLoaderUI.GetImporter ();
        let files = isGltf ? inputFiles : importer.GetFileList ().GetFiles ();
        if (isGltf) {
            let size = GetSceneGeometrySize (gltfScene);
            console.info ('[ModelCache] Keeping ' + importResult.mainFile + ' in memory: ' + Math.round (size / (1024 * 1024)) + ' MB of geometry');
            this.openedModelCache.PutGltf (GetFileListKey (inputFiles), importResult, gltfScene, size);
        } else if (!mainFileWasSelected) {
            let fileList = importer.GetFileList ();
            this.openedModelCache.Put (GetFileListKey (fileList.GetFiles ()), fileList, importResult);
        }
        for (let file of files) {
            if (file.source !== FileSource.Url || file.content === null || file.content === undefined || file.content.byteLength === 0) {
                continue;
            }
            let key = GetVersionedUrlKey (file.data);
            if (key !== null && !keysFromDisk.has (key)) {
                this.downloadedFileCache.Put (key, file.content);
            }
        }
    }

    // A model that fails to import from cached files gets one more try with fresh downloads,
    // in case the cached copy was damaged.
    RetryWithoutCachedFiles (files, settings, libraryModel, cachedKeys)
    {
        setTimeout (async () => {
            for (let key of cachedKeys) {
                await this.downloadedFileCache.Remove (key);
            }
            for (let file of files) {
                if (file.source === FileSource.Url) {
                    file.content = null;
                }
            }
            this.LoadModelFromInputFiles (files, settings, libraryModel, true);
        }, 0);
    }

    CreateModelLoadCallbacks (files, settings, libraryModel, isGltf, keysFromDisk)
    {
        let callbacks = {
            keysFromDisk : keysFromDisk,
            isFromMemory : false,
            onStart : () =>
            {
                this.SetUIState (WebsiteUIState.Loading);
                this.ClearModel ();
            },
            onFinish : (importResult, threeObject, mainFileWasSelected) =>
            {
                // A new glTF scene is kept as it is, and a copy is shown, so it can be shown again.
                let gltfScene = null;
                if (isGltf && !callbacks.isFromMemory) {
                    gltfScene = threeObject;
                    threeObject = CloneSceneForDisplay (gltfScene);
                }
                this.SetUIState (WebsiteUIState.Model);
                this.OnModelLoaded (importResult, threeObject);
                this.SetLibraryModel (libraryModel);
                let importedExtension = GetFileExtension (importResult.mainFile);
                HandleEvent ('model_loaded', importedExtension);
                if (!callbacks.isFromMemory) {
                    this.StoreLoadedModel (files, importResult, gltfScene, mainFileWasSelected, callbacks.keysFromDisk);
                }
            },
            onRender : () =>
            {
                this.viewer.Render ();
            },
            onError : (importError) =>
            {
                if (callbacks.keysFromDisk.size > 0) {
                    console.warn ('[ModelCache] Import from cached files failed, downloading again: ' + importError.message);
                    this.RetryWithoutCachedFiles (files, settings, libraryModel, callbacks.keysFromDisk);
                    return true;
                }
                this.SetUIState (WebsiteUIState.Intro);
                let extensionStr = null;
                if (importError.mainFile !== null) {
                    extensionStr = GetFileExtension (importError.mainFile);
                } else {
                    let extensions = [];
                    let importer = this.modelLoaderUI.GetImporter ();
                    let fileList = importer.GetFileList ().GetFiles ();
                    for (let i = 0; i < fileList.length; i++) {
                        let extension = fileList[i].extension;
                        extensions.push (extension);
                    }
                    extensionStr = extensions.join (',');
                }
                if (importError.code === ImportErrorCode.NoImportableFile) {
                    HandleEvent ('no_importable_file', extensionStr);
                } else if (importError.code === ImportErrorCode.FailedToLoadFile) {
                    HandleEvent ('failed_to_load_file', extensionStr);
                } else if (importError.code === ImportErrorCode.ImportFailed) {
                    HandleEvent ('import_failed', extensionStr, {
                        error_message : importError.message
                    });
                }
            }
        };
        return callbacks;
    }

    ClearHashIfNotOnlyUrlList (inputFiles)
    {
        let isOnlyUrl = inputFiles.length > 0 && inputFiles.every ((file) => file.source === FileSource.Url);
        if (!isOnlyUrl && this.hashHandler.HasHash ()) {
            this.hashHandler.SkipNextEventHandler ();
            this.hashHandler.ClearHash ();
        }
    }

    // The edges toggle in Settings and the Display menu share one state: keep them in step.
    UpdateEdgeDisplay ()
    {
        let showEdges = this.settings.edgeSettings.showEdges;
        if (showEdges !== DisplayModeHasEdges (this.settings.displayMode)) {
            this.settings.displayMode = showEdges ? DisplayMode.ShadedWithEdges : DisplayMode.Shaded;
        }
        this.settings.SaveToCookies ();
        this.ApplyDisplayMode ();
    }

    ApplyDisplayMode ()
    {
        let edgeSettings = this.settings.edgeSettings.Clone ();
        edgeSettings.showEdges = DisplayModeHasEdges (this.settings.displayMode);
        if (this.settings.displayMode === DisplayMode.HiddenLinesRemoved || this.settings.displayMode === DisplayMode.Wireframe) {
            // Only the edges are drawn, so they need to stand out from the background.
            edgeSettings.edgeColor = (this.settings.themeId === Theme.Dark ? new RGBColor (225, 225, 225) : new RGBColor (40, 40, 40));
        }
        this.viewer.SetDisplayMode (this.settings.displayMode);
        this.viewer.SetEdgeSettings (edgeSettings);
    }

    SetDisplayMode (displayMode)
    {
        this.settings.displayMode = displayMode;
        this.settings.edgeSettings.showEdges = DisplayModeHasEdges (displayMode);
        this.sidebar.UpdateControlsStatus ();
        HandleEvent ('display_mode_changed', displayMode.toString ());
        this.settings.SaveToCookies ();
        this.ApplyDisplayMode ();
    }

    ResetSectionSettingsForModel ()
    {
        let boundingBox = this.viewer.GetBoundingBox ((meshUserData) => {
            return true;
        });
        this.sectionSettings = CreateDefaultSectionSettings (boundingBox);
        this.sectionSettings.enabled = false;
        this.viewer.SetSectionSettings (this.sectionSettings);
        this.UpdateSectionButton ();
    }

    GetVisibleModelBoundingBox ()
    {
        if (!this.HasLoadedModel ()) {
            return null;
        }
        return this.viewer.GetBoundingBox ((meshUserData) => {
            return this.navigator.IsMeshVisible (meshUserData.originalMeshInstance.id);
        });
    }

    HasActiveSectionView ()
    {
        return this.sectionSettings.enabled && this.sectionSettings.HasActivePlane ();
    }

    UpdateSectionButton ()
    {
        this.panelHost.GetButton ('section').SetActive (this.HasActiveSectionView ());
    }

    OpenSectionViewPanel (panel)
    {
        this.navigator.ClearSelection ();
        this.sectionPreviousSettings = this.sectionSettings.Clone ();
        let previewSettings = this.sectionSettings.Clone ();
        previewSettings.enabled = true;
        previewSettings.usePartColorCaps = false;
        previewSettings.showPlaneOverlays = true;
        let hasEnabledPlane = false;
        for (let plane of previewSettings.planes) {
            if (plane.enabled) {
                hasEnabledPlane = true;
                break;
            }
        }
        if (!hasEnabledPlane) {
            previewSettings.planes[0].enabled = true;
        }

        let bodyDiv = panel.GetBodyDiv ();
        ClearDomElement (bodyDiv);
        let sectionDiv = AddDiv (bodyDiv, 'ov_section_panel');
        if (this.HasActiveSectionView ()) {
            let turnOffButton = AddDiv (bodyDiv, 'ov_button outline ov_floating_panel_wide_button', Loc ('Turn off section view'));
            turnOffButton.addEventListener ('click', () => {
                this.DisableSectionView ();
            });
        }

        this.viewer.SetSectionSettings (previewSettings);
        this.sectionViewPanel = new SectionViewPanel (sectionDiv, previewSettings, this.GetVisibleModelBoundingBox (), {
            onPreview : (settings) => {
                let previewSettings = settings.Clone ();
                previewSettings.usePartColorCaps = false;
                previewSettings.showPlaneOverlays = true;
                this.viewer.SetSectionSettings (previewSettings);
            },
            onApply : (settings) => {
                this.sectionViewPanel = null;
                this.sectionSettings = settings.Clone ();
                this.sectionSettings.usePartColorCaps = true;
                this.sectionSettings.showPlaneOverlays = false;
                this.viewer.SetSectionSettings (this.sectionSettings);
                this.panelHost.Close ();
            },
            onCancel : () => {
                this.panelHost.Close ();
            }
        });
    }

    // Closing the panel without applying keeps the section view that was there before.
    CloseSectionViewPanel ()
    {
        if (this.sectionViewPanel !== null) {
            this.sectionViewPanel = null;
            this.sectionSettings = this.sectionPreviousSettings.Clone ();
            this.sectionSettings.showPlaneOverlays = false;
            this.viewer.SetSectionSettings (this.sectionSettings);
        }
        this.sectionPreviousSettings = null;
        this.UpdateSectionButton ();
    }

    DisableSectionView ()
    {
        this.sectionViewPanel = null;
        this.sectionSettings.enabled = false;
        this.sectionSettings.showPlaneOverlays = false;
        this.viewer.SetSectionSettings (this.sectionSettings);
        this.panelHost.Close ();
        this.UpdateSectionButton ();
    }

    SetComponentDragMode (isActive)
    {
        if (isActive) {
            this.navigator.ClearSelection ();
        }
        this.componentDragController.SetActive (isActive);
    }

    ResetComponentPositions ()
    {
        this.componentDragController.Reset ();
        this.ClearExplode ();
        this.UpdateMoveButton ();
    }

    UpdateMoveButton ()
    {
        this.panelHost.GetButton ('move').SetActive (this.viewer.HasComponentTranslations () && !this.explodeController.IsExploded ());
        this.panelHost.GetButton ('explode').SetActive (this.explodeController.IsExploded ());
    }

    SetExplodeFactor (factor)
    {
        this.explodeController.SetFactor (factor);
        this.UpdateMoveButton ();
    }

    ClearExplode ()
    {
        this.explodeController.Clear ();
        if (this.explodeSlider !== null) {
            this.explodeSlider.value = 0;
            this.explodeValueDiv.innerHTML = '0%';
        }
    }

    CreateFloatingPanels ()
    {
        this.panelHost.AddPanel ('parts', 'meshes', Loc ('Parts'), {
            onResize : () => {
                this.navigator.Resize ();
            }
        });
        this.panelHost.AddSeparator ();
        this.panelHost.AddPanel ('section', 'sectionView', Loc ('Section View'), {
            onOpen : (panel) => {
                this.OpenSectionViewPanel (panel);
            },
            onClose : () => {
                this.CloseSectionViewPanel ();
            }
        });

        let measurePanel = this.panelHost.AddPanel ('measure', 'measure', Loc ('Measure'), {
            onOpen : () => {
                HandleEvent ('measure_tool_activated', 'on');
                this.navigator.ClearSelection ();
                this.measureTool.SetActive (true);
            },
            onClose : () => {
                HandleEvent ('measure_tool_activated', 'off');
                this.measureTool.SetActive (false);
            }
        });
        AddDiv (measurePanel.GetBodyDiv (), 'ov_floating_panel_text', Loc ('Click two points on the model. The distance between them, and the angle and distance of the two faces, appear at the top of the view.'));
        this.measureTool.SetButton ({
            SetSelected : () => {}
        });

        let movePanel = this.panelHost.AddPanel ('move', 'drag_components', Loc ('Move Parts'), {
            onOpen : () => {
                this.SetComponentDragMode (true);
            },
            onClose : () => {
                this.SetComponentDragMode (false);
            }
        });
        AddDiv (movePanel.GetBodyDiv (), 'ov_floating_panel_text', Loc ('Drag a part to move it. The view rotates when you drag the background.'));
        let resetButton = AddDiv (movePanel.GetBodyDiv (), 'ov_button outline ov_floating_panel_wide_button', Loc ('Reset part positions'));
        resetButton.addEventListener ('click', () => {
            this.ResetComponentPositions ();
        });

        let explodePanel = this.panelHost.AddPanel ('explode', 'explode', Loc ('Explode'), {});
        AddDiv (explodePanel.GetBodyDiv (), 'ov_floating_panel_text', Loc ('Slide to move the parts away from the centre of the model.'));
        let explodeRow = AddDiv (explodePanel.GetBodyDiv (), 'ov_explode_row');
        this.explodeSlider = AddDomElement (explodeRow, 'input', 'ov_explode_slider');
        this.explodeSlider.setAttribute ('type', 'range');
        this.explodeSlider.setAttribute ('min', '0');
        this.explodeSlider.setAttribute ('max', '100');
        this.explodeSlider.setAttribute ('aria-label', Loc ('Explode'));
        this.explodeSlider.value = 0;
        this.explodeValueDiv = AddDiv (explodeRow, 'ov_explode_value', '0%');
        this.explodeSlider.addEventListener ('input', () => {
            let percent = parseInt (this.explodeSlider.value, 10);
            this.explodeValueDiv.innerHTML = percent.toString () + '%';
            this.SetExplodeFactor (percent / 100.0);
        });
        let explodeResetButton = AddDiv (explodePanel.GetBodyDiv (), 'ov_button outline ov_floating_panel_wide_button', Loc ('Reset part positions'));
        explodeResetButton.addEventListener ('click', () => {
            this.ResetComponentPositions ();
        });

        this.panelHost.AddSeparator ();
        this.panelHost.AddPanel ('properties', 'details', Loc ('Properties'), {
            onResize : () => {
                this.sidebar.ResizeDetails ();
            }
        });
        this.panelHost.AddPanel ('settings', 'settings', Loc ('Settings'), {
            onResize : () => {
                this.sidebar.ResizeSettings ();
            }
        });
    }

    UpdateEnvironmentMap ()
    {
        let envMapPath = 'assets/envmaps/' + this.settings.environmentMapName + '/';
        let envMapTextures = [
            envMapPath + 'posx.jpg',
            envMapPath + 'negx.jpg',
            envMapPath + 'posy.jpg',
            envMapPath + 'negy.jpg',
            envMapPath + 'posz.jpg',
            envMapPath + 'negz.jpg'
        ];
        let environmentSettings = new EnvironmentSettings (envMapTextures, this.settings.backgroundIsEnvMap);
        this.viewer.SetEnvironmentMapSettings (environmentSettings);
    }

    SwitchTheme (newThemeId, resetColors)
    {
        this.settings.themeId = newThemeId;
        this.themeHandler.SwitchTheme (this.settings.themeId);
        if (resetColors) {
            let defaultSettings = new Settings (this.settings.themeId);
            this.settings.backgroundColor = defaultSettings.backgroundColor;
            this.settings.defaultLineColor = defaultSettings.defaultLineColor;
            this.settings.defaultColor = defaultSettings.defaultColor;
            this.sidebar.UpdateControlsStatus ();

            this.viewer.SetBackgroundColor (this.settings.backgroundColor);
            let modelLoader = this.modelLoaderUI.GetModelLoader ();
            if (modelLoader.GetDefaultMaterials () !== null) {
                ReplaceDefaultMaterialsColor (this.model, this.settings.defaultColor, this.settings.defaultLineColor);
                modelLoader.ReplaceDefaultMaterialsColor (this.settings.defaultColor, this.settings.defaultLineColor);
            }
        }

        this.settings.SaveToCookies ();
        if (resetColors && (this.settings.displayMode === DisplayMode.HiddenLinesRemoved || this.settings.displayMode === DisplayMode.Wireframe)) {
            this.ApplyDisplayMode ();
        }
    }

    InitViewer ()
    {
        let canvas = AddDomElement (this.parameters.viewerDiv, 'canvas');
        this.viewer.Init (canvas);
        canvas.addEventListener ('mouseleave', () => {
            this.HideHoverLabel ();
        });
        canvas.addEventListener ('mousedown', () => {
            this.HideHoverLabel ();
        });
        this.ApplyDisplayMode ();
        this.viewer.SetBackgroundColor (this.settings.backgroundColor);
        this.viewer.SetNavigationMode (this.cameraSettings.navigationMode);
        this.viewer.SetProjectionMode (this.cameraSettings.projectionMode);
        this.UpdateEnvironmentMap ();
    }

    GetStandardViewItems ()
    {
        let views = [
            [StandardView.Front, Loc ('Front'), '1'],
            [StandardView.Back, Loc ('Back'), '2'],
            [StandardView.Left, Loc ('Left'), '3'],
            [StandardView.Right, Loc ('Right'), '4'],
            [StandardView.Top, Loc ('Top'), '5'],
            [StandardView.Bottom, Loc ('Bottom'), '6'],
            [StandardView.Isometric, Loc ('Isometric'), '7']
        ];
        return views.map ((view) => {
            return {
                name : view[1],
                shortcut : view[2],
                onClick : () => {
                    this.SetStandardView (view[0]);
                }
            };
        });
    }

    GetDisplayModeItems ()
    {
        let modes = [
            { mode : DisplayMode.ShadedWithEdges, name : Loc ('Shaded with edges') },
            { mode : DisplayMode.Shaded, name : Loc ('Shaded') },
            { mode : DisplayMode.HiddenLinesRemoved, name : Loc ('Hidden lines removed') },
            { mode : DisplayMode.Wireframe, name : Loc ('Wireframe') }
        ];
        return modes.map ((item) => {
            return {
                name : item.name,
                checked : this.settings.displayMode === item.mode,
                onClick : () => {
                    this.SetDisplayMode (item.mode);
                }
            };
        });
    }

    GetViewSettingsItems ()
    {
        let isPerspective = (this.cameraSettings.projectionMode === ProjectionMode.Perspective);
        let isFixedUp = (this.cameraSettings.navigationMode === NavigationMode.FixedUpVector);
        let upDirection = this.viewer.GetUpDirection ();
        return [
            {
                name : Loc ('Perspective'),
                checked : isPerspective,
                onClick : () => {
                    this.SetProjectionMode (ProjectionMode.Perspective);
                }
            },
            {
                name : Loc ('Orthographic'),
                checked : !isPerspective,
                onClick : () => {
                    this.SetProjectionMode (ProjectionMode.Orthographic);
                }
            },
            { separator : true },
            {
                name : Loc ('Keep the up direction'),
                checked : isFixedUp,
                onClick : () => {
                    this.SetNavigationMode (NavigationMode.FixedUpVector);
                }
            },
            {
                name : Loc ('Rotate freely'),
                checked : !isFixedUp,
                onClick : () => {
                    this.SetNavigationMode (NavigationMode.FreeOrbit);
                }
            },
            { separator : true },
            {
                name : Loc ('Y axis up'),
                checked : upDirection === Direction.Y,
                onClick : () => {
                    this.viewer.SetUpVector (Direction.Y, true);
                }
            },
            {
                name : Loc ('Z axis up'),
                checked : upDirection === Direction.Z,
                onClick : () => {
                    this.viewer.SetUpVector (Direction.Z, true);
                }
            },
            {
                name : Loc ('Flip up direction'),
                icon : 'flip',
                onClick : () => {
                    this.viewer.FlipUpVector ();
                }
            }
        ];
    }

    SetStandardView (view)
    {
        if (!this.HasLoadedModel ()) {
            return;
        }
        let boundingSphere = this.viewer.GetBoundingSphere ((meshUserData) => {
            return this.navigator.IsMeshVisible (meshUserData.originalMeshInstance.id);
        });
        this.viewer.SetStandardView (view, boundingSphere, true);
    }

    SetProjectionMode (projectionMode)
    {
        this.cameraSettings.projectionMode = projectionMode;
        this.cameraSettings.SaveToCookies ();
        this.viewer.SetProjectionMode (projectionMode);
        this.sidebar.UpdateControlsVisibility ();
    }

    SetNavigationMode (navigationMode)
    {
        this.cameraSettings.navigationMode = navigationMode;
        this.cameraSettings.SaveToCookies ();
        this.viewer.SetNavigationMode (navigationMode);
    }

    ToggleFullscreen ()
    {
        if (document.fullscreenElement) {
            document.exitFullscreen ();
        } else if (document.documentElement.requestFullscreen) {
            document.documentElement.requestFullscreen ();
        }
    }

    InitToolbar ()
    {
        function AddButton (toolbar, imageName, imageTitle, classNames, onClick)
        {
            let button = toolbar.AddImageButton (imageName, imageTitle, () => {
                onClick (button);
            });
            for (let className of classNames) {
                button.AddClass (className);
            }
            return button;
        }

        function AddMenuButton (toolbar, imageName, imageTitle, classNames, getItems)
        {
            let button = AddButton (toolbar, imageName, imageTitle, classNames, () => {
                button.SetSelected (true);
                let menu = ShowMenuBelowElement (button.buttonDiv, getItems ());
                menu.SetCloseHandler (() => {
                    button.SetSelected (false);
                });
            });
            button.AddClass ('menu');
            AddSvgIconElement (button.buttonDiv, 'caret_down', 'ov_toolbar_caret');
            return button;
        }

        AddButton (this.toolbar, 'home', Loc ('Home view'), ['only_on_model'], () => {
            this.SetStandardView (StandardView.Isometric);
        });
        AddButton (this.toolbar, 'fit', Loc ('Zoom to fit'), ['only_on_model'], () => {
            this.FitModelToWindow (false);
        });
        AddMenuButton (this.toolbar, 'views', Loc ('Views'), ['only_on_model', 'only_full_width'], () => {
            return this.GetStandardViewItems ();
        });
        AddMenuButton (this.toolbar, 'display_mode', Loc ('Display'), ['only_on_model', 'only_full_width'], () => {
            return this.GetDisplayModeItems ();
        });
        AddMenuButton (this.toolbar, 'view_settings', Loc ('View settings'), ['only_on_model', 'only_full_width'], () => {
            return this.GetViewSettingsItems ();
        });
        AddMenuButton (this.toolbar, 'views', Loc ('View'), ['only_on_model', 'only_small_width'], () => {
            return [
                ...this.GetStandardViewItems (),
                { separator : true },
                ...this.GetDisplayModeItems (),
                { separator : true },
                ...this.GetViewSettingsItems (),
                { separator : true },
                ...this.GetSelectionLevelItems (),
                { separator : true },
                {
                    name : Loc ('Full screen'),
                    icon : 'fullscreen',
                    onClick : () => {
                        this.ToggleFullscreen ();
                    }
                }
            ];
        });
        this.selectionLevelButton = AddMenuButton (this.toolbar, 'select_assembly', Loc ('Select subassemblies'), ['only_on_model', 'only_full_width'], () => {
            return this.GetSelectionLevelItems ();
        });
        this.SetSelectionLevel (this.settings.selectionLevel);
        let fullscreenButton = AddButton (this.toolbar, 'fullscreen', Loc ('Full screen'), ['only_on_model', 'only_full_width'], () => {
            this.ToggleFullscreen ();
        });
        document.addEventListener ('fullscreenchange', () => {
            let isFullscreen = (document.fullscreenElement !== null);
            SetSvgIconImageElement (fullscreenButton.buttonImg, isFullscreen ? 'fullscreen_exit' : 'fullscreen');
            fullscreenButton.SetSelected (isFullscreen);
        });

        let pluginExportItems = [];
        EnumeratePlugins (PluginType.Toolbar, (plugin) => {
            plugin.registerButtons ({
                createSeparator : (classNames) => {
                    pluginExportItems.push ({ separator : true });
                },
                createButton : (icon, title, classNames, onClick) => {
                    pluginExportItems.push ({
                        name : title,
                        icon : icon,
                        onClick : onClick
                    });
                },
                getModel : () => {
                    return this.model;
                }
            });
        });

        AddMenuButton (this.toolbarRight, 'open', Loc ('Open'), [], () => {
            return [
                {
                    name : Loc ('Open files'),
                    icon : 'open',
                    onClick : () => {
                        this.OpenFileBrowserDialog ();
                    }
                },
                {
                    name : Loc ('Open folder'),
                    icon : 'open_folder',
                    onClick : () => {
                        this.parameters.folderInput.click ();
                    }
                },
                {
                    name : Loc ('Open from link'),
                    icon : 'open_url',
                    onClick : () => {
                        ShowOpenUrlDialog ((urls) => {
                            if (urls.length > 0) {
                                this.hashHandler.SetModelFilesToHash (urls);
                            }
                        });
                    }
                }
            ];
        });
        AddButton (this.toolbarRight, 'share', Loc ('Share'), ['only_on_model'], () => {
            this.ShowSharing ();
        });
        AddMenuButton (this.toolbarRight, 'download', Loc ('Download and export'), ['only_on_model'], () => {
            let items = [
                {
                    name : Loc ('Download model'),
                    icon : 'download',
                    onClick : () => {
                        HandleEvent ('model_downloaded', '');
                        let importer = this.modelLoaderUI.GetImporter ();
                        DownloadModel (importer);
                    }
                },
                {
                    name : Loc ('Export to another format'),
                    icon : 'export',
                    onClick : () => {
                        ShowExportDialog (this.model, this.viewer, {
                            isMeshVisible : (meshInstanceId) => {
                                return this.navigator.IsMeshVisible (meshInstanceId);
                            }
                        });
                    }
                },
                {
                    name : Loc ('Save a picture'),
                    icon : 'snapshot',
                    onClick : () => {
                        ShowSnapshotDialog (this.viewer);
                    }
                }
            ];
            if (pluginExportItems.length > 0) {
                items.push ({ separator : true });
                items.push (...pluginExportItems);
            }
            return items;
        });

        let themeButton = AddButton (this.toolbarRight, 'dark_mode', Loc ('Dark mode'), [], () => {
            let newThemeId = (this.settings.themeId === Theme.Light ? Theme.Dark : Theme.Light);
            HandleEvent ('theme_changed', newThemeId === Theme.Light ? 'light' : 'dark');
            this.SwitchTheme (newThemeId, true);
            UpdateThemeButton ();
        });
        let UpdateThemeButton = () => {
            let isLight = (this.settings.themeId === Theme.Light);
            SetSvgIconImageElement (themeButton.buttonImg, isLight ? 'dark_mode' : 'light_mode');
            themeButton.SetTitle (isLight ? Loc ('Dark mode') : Loc ('Light mode'));
        };
        UpdateThemeButton ();

        this.parameters.fileInput.addEventListener ('change', (ev) => {
            if (ev.target.files.length > 0) {
                HandleEvent ('model_load_started', 'open_file');
                this.LoadModelFromFileList (ev.target.files);
            }
            ev.target.value = '';
        });
        this.parameters.folderInput.addEventListener ('change', (ev) => {
            if (ev.target.files.length > 0) {
                HandleEvent ('model_load_started', 'open_folder');
                this.LoadModelFromFileList (ev.target.files);
            }
            ev.target.value = '';
        });
    }

    InitKeyboard ()
    {
        document.addEventListener ('keydown', (ev) => {
            let target = ev.target;
            if (target !== null && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
                return;
            }
            if (this.uiState !== WebsiteUIState.Model || document.querySelector ('.ov_modal') !== null) {
                return;
            }
            if (this.HandleKey (ev)) {
                ev.preventDefault ();
            }
        });
    }

    HandleKey (ev)
    {
        let key = ev.key;
        let hasCommandKey = ev.ctrlKey || ev.metaKey;
        if (ev.altKey) {
            return false;
        }
        if (hasCommandKey) {
            let lowerKey = key.toLowerCase ();
            if (lowerKey === 'z' && !ev.shiftKey) {
                this.navigator.Undo ();
                return true;
            }
            if (lowerKey === 'y' || (lowerKey === 'z' && ev.shiftKey)) {
                this.navigator.Redo ();
                return true;
            }
            return false;
        }
        if (key === 'Escape') {
            if (this.navigator.HasSelection ()) {
                this.navigator.ClearSelection ();
            } else {
                this.panelHost.Close ();
            }
            return true;
        }
        if (key === 'f' || key === 'F') {
            this.FitModelToWindow (false);
            return true;
        }
        if (key === 'h' && !ev.shiftKey) {
            let meshIds = this.navigator.GetSelectedMeshIds ();
            if (meshIds.length > 0) {
                this.navigator.SetMeshesVisible (meshIds, false);
            }
            return true;
        }
        if (key === 't' || key === 'T') {
            let meshIds = this.navigator.GetSelectedMeshIds ();
            if (meshIds.length > 0) {
                let allTransparent = meshIds.every ((meshId) => this.navigator.IsMeshTransparent (meshId));
                this.navigator.SetMeshesTransparent (meshIds, !allTransparent);
            }
            return true;
        }
        if (key === 'H' && ev.shiftKey) {
            this.navigator.ShowAllMeshes (true);
            return true;
        }
        let views = [StandardView.Front, StandardView.Back, StandardView.Left, StandardView.Right, StandardView.Top, StandardView.Bottom, StandardView.Isometric];
        let viewIndex = parseInt (key, 10);
        if (viewIndex >= 1 && viewIndex <= views.length) {
            this.SetStandardView (views[viewIndex - 1]);
            return true;
        }
        return false;
    }

    InitDragAndDrop ()
    {
        window.addEventListener ('dragstart', (ev) => {
            ev.preventDefault ();
        }, false);

        window.addEventListener ('dragover', (ev) => {
            ev.stopPropagation ();
            ev.preventDefault ();
            ev.dataTransfer.dropEffect = 'copy';
        }, false);

        window.addEventListener ('drop', (ev) => {
            ev.stopPropagation ();
            ev.preventDefault ();
            GetFilesFromDataTransfer (ev.dataTransfer, (files) => {
                if (files.length > 0) {
                    HandleEvent ('model_load_started', 'drop');
                    this.LoadModelFromFileList (files);
                }
            });
        }, false);
    }

    InitSidebar ()
    {
        this.sidebar.Init ({
            getShadingType : () => {
                return this.viewer.GetShadingType ();
            },
            getProjectionMode : () => {
                return this.viewer.GetProjectionMode ();
            },
            getDefaultMaterials : () => {
                return GetDefaultMaterials (this.model);
            },
            onEnvironmentMapChanged : () => {
                this.settings.SaveToCookies ();
                this.UpdateEnvironmentMap ();
                if (this.measureTool.IsActive ()) {
                    this.measureTool.UpdatePanel ();
                }
            },
            onBackgroundColorChanged : () => {
                this.settings.SaveToCookies ();
                this.viewer.SetBackgroundColor (this.settings.backgroundColor);
                if (this.measureTool.IsActive ()) {
                    this.measureTool.UpdatePanel ();
                }
            },
            onDefaultColorChanged : () => {
                this.settings.SaveToCookies ();
                let modelLoader = this.modelLoaderUI.GetModelLoader ();
                if (modelLoader.GetDefaultMaterials () !== null) {
                    ReplaceDefaultMaterialsColor (this.model, this.settings.defaultColor, this.settings.defaultLineColor);
                    modelLoader.ReplaceDefaultMaterialsColor (this.settings.defaultColor, this.settings.defaultLineColor);
                }
                this.viewer.Render ();
            },
            onEdgeDisplayChanged : () => {
                HandleEvent ('edge_display_changed', this.settings.edgeSettings.showEdges ? 'on' : 'off');
                this.UpdateEdgeDisplay ();
            }
        });
    }

    InitNavigator ()
    {
        this.navigator.Init ({
            fitMeshToWindow : (meshInstanceId) => {
                this.FitMeshToWindow (meshInstanceId);
            },
            fitMeshesToWindow : (meshInstanceIdSet) => {
                this.FitMeshesToWindow (meshInstanceIdSet);
            },
            onMeshVisibilityChanged : () => {
                this.UpdateMeshesVisibility ();
            },
            onMeshSelectionChanged : () => {
                this.UpdateMeshesSelection ();
            },
            onSelectionChanged : () => {
                this.OnSelectionChanged ();
            },
            onTreeContextMenu : (ev) => {
                this.ShowSelectionContextMenu ({
                    x : ev.clientX,
                    y : ev.clientY
                });
            }
        });
    }

    CreateHeaderButton (icon, title, link)
    {
        let buttonLink = CreateDomElement ('a');
        buttonLink.setAttribute ('href', link);
        buttonLink.setAttribute ('target', '_blank');
        buttonLink.setAttribute ('rel', 'noopener noreferrer');
        InstallTooltip (buttonLink, title);
        AddSvgIconElement (buttonLink, icon, 'header_button');
        this.parameters.headerButtonsDiv.appendChild (buttonLink);
        return buttonLink;
    }

    InitCookieConsent ()
    {
        let accepted = CookieGetBoolVal ('ov_cookie_consent', false);
        if (accepted) {
            return;
        }

        let text = Loc ('This website uses cookies to offer you better user experience. See the details at the <a target="_blank" href="info/privacy.html">Privacy Policy</a> page.');
        let popupDiv = AddDiv (document.body, 'ov_bottom_floating_panel');
        AddDiv (popupDiv, 'ov_floating_panel_text', text);
        let acceptButton = AddDiv (popupDiv, 'ov_button ov_floating_panel_button', Loc ('Accept'));
        acceptButton.addEventListener ('click', () => {
            CookieSetBoolVal ('ov_cookie_consent', true);
            popupDiv.remove ();
        });
    }
}
