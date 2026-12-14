import { GetFileExtension, TransformFileHostUrls } from '../engine/io/fileutils.js';
import { InputFilesFromFileObjects, InputFilesFromUrls } from '../engine/import/importerfiles.js';
import { ImportErrorCode, ImportSettings } from '../engine/import/importer.js';
import { NavigationMode, ProjectionMode } from '../engine/viewer/camera.js';
import { RGBColor } from '../engine/model/color.js';
import { StandardView, Viewer } from '../engine/viewer/viewer.js';
import { AddDiv, AddDomElement, ShowDomElement, SetDomElementOuterHeight, CreateDomElement, GetDomElementOuterWidth, ClearDomElement } from '../engine/viewer/domutils.js';
import { FloatingPanelHost } from './floatingpanel.js';
import { NavigatorFilesPanel } from './navigatorfilespanel.js';
import { CallApi, GetModelLink } from './apiclient.js';
import { CalculatePopupPositionToScreen, ShowListPopup, ShowMessageDialog } from './dialogs.js';
import { HandleEvent } from './eventhandler.js';
import { HashHandler } from './hashhandler.js';
import { Navigator, Selection, SelectionType } from './navigator.js';
import { CameraSettings, Settings, Theme } from './settings.js';
import { Sidebar } from './sidebar.js';
import { CreateDefaultSectionSettings, SectionViewPanel } from './sectionviewpanel.js';
import { ThemeHandler } from './themehandler.js';
import { ThreeModelLoaderUI } from './threemodelloaderui.js';
import { Toolbar } from './toolbar.js';
import { DownloadModel, ShowExportDialog } from './exportdialog.js';
import { ShowSnapshotDialog } from './snapshotdialog.js';
import { AddCopyButton, AddSvgIconElement, AddTextDiv, GetFilesFromDataTransfer, InstallTooltip, SetSvgIconImageElement } from './utils.js';
import { ShowMenuBelowElement } from './menu.js';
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
        this.themeHandler = new ThemeHandler ();
        this.highlightColor = new RGBColor (142, 201, 240);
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
        if (!this.LoadModelFromQueryParameters ()) {
            this.OnHashChange ();
        }

        window.addEventListener ('resize', () => {
			this.layouter.Resize ();
		});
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
        this.navigator.Clear ();
        this.sidebar.Clear ();
        this.filesPanel.Clear ();

        this.measureTool.SetActive (false);
        this.SetComponentDragMode (false);
        this.viewer.ResetComponentTranslations ();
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

    OnModelClicked (button, mouseCoordinates)
    {
        if (button !== 1) {
            return;
        }

        if (this.measureTool.IsActive ()) {
            this.measureTool.Click (mouseCoordinates);
            return;
        }

        let meshUserData = this.viewer.GetMeshUserDataUnderMouse (IntersectionMode.MeshAndLine, mouseCoordinates);
        if (meshUserData === null) {
            this.navigator.SetSelection (null);
        } else {
            this.navigator.SetSelection (new Selection (SelectionType.Mesh, meshUserData.originalMeshInstance.id));
        }
    }

    OnModelMouseMoved (mouseCoordinates)
    {
        if (this.measureTool.IsActive ()) {
            this.measureTool.MouseMove (mouseCoordinates);
        }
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
        let meshUserData = this.viewer.GetMeshUserDataUnderMouse (IntersectionMode.MeshAndLine, mouseCoordinates);
        let items = [];
        if (meshUserData === null) {
            items.push ({
                name : Loc ('Fit model to window'),
                icon : 'fit',
                onClick : () => {
                    this.FitModelToWindow (false);
                }
            });
            if (this.navigator.HasHiddenMesh ()) {
                items.push ({
                    name : Loc ('Show all meshes'),
                    icon : 'visible',
                    onClick : () => {
                        this.navigator.ShowAllMeshes (true);
                    }
                });
            }
        } else {
            items.push ({
                name : Loc ('Hide mesh'),
                icon : 'hidden',
                onClick : () => {
                    this.navigator.ToggleMeshVisibility (meshUserData.originalMeshInstance.id);
                }
            });
            items.push ({
                name : Loc ('Fit mesh to window'),
                icon : 'fit',
                onClick : () => {
                    this.navigator.FitMeshToWindow (meshUserData.originalMeshInstance.id);
                }
            });
            if (this.navigator.MeshItemCount () > 1) {
                let isMeshIsolated = this.navigator.IsMeshIsolated (meshUserData.originalMeshInstance.id);
                items.push ({
                    name : isMeshIsolated ? Loc ('Remove isolation') : Loc ('Isolate mesh'),
                    icon : isMeshIsolated ? 'deisolate' : 'isolate',
                    onClick : () => {
                        if (isMeshIsolated) {
                            this.navigator.ShowAllMeshes (true);
                        } else {
                            this.navigator.IsolateMesh (meshUserData.originalMeshInstance.id);
                        }
                    }
                });
            }
        }
        ShowListPopup (items, {
            calculatePosition : (contentDiv) => {
                return CalculatePopupPositionToScreen (globalMouseCoordinates, contentDiv);
            },
            onClick : (index) => {
                let clickedItem = items[index];
                clickedItem.onClick ();
            }
        });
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
                    CallApi ('POST', 'auth/logout').then (() => {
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
    }

    UpdateMeshesSelection ()
    {
        let selectedMeshId = this.navigator.GetSelectedMeshId ();
        this.viewer.SetMeshesHighlight (this.highlightColor, (meshUserData) => {
            if (selectedMeshId !== null && meshUserData.originalMeshInstance.id.IsEqual (selectedMeshId)) {
                return true;
            }
            return false;
        });
    }

    LoadModelFromUrlList (urls, settings, libraryModel = null)
    {
        let inputFiles = InputFilesFromUrls (urls);
        this.LoadModelFromInputFiles (inputFiles, settings, libraryModel);
        this.ClearHashIfNotOnlyUrlList ();
    }

    LoadModelFromFileList (files)
    {
        let importSettings = new ImportSettings ();
        importSettings.defaultLineColor = this.settings.defaultLineColor;
        importSettings.defaultColor = this.settings.defaultColor;
        let inputFiles = InputFilesFromFileObjects (files);
        this.LoadModelFromInputFiles (inputFiles, importSettings);
        this.ClearHashIfNotOnlyUrlList ();
    }

    LoadModelFromInputFiles (files, settings, libraryModel = null)
    {
        this.modelLoaderUI.LoadModel (files, settings, {
            onStart : () =>
            {
                this.SetUIState (WebsiteUIState.Loading);
                this.ClearModel ();
            },
            onFinish : (importResult, threeObject) =>
            {
                this.SetUIState (WebsiteUIState.Model);
                this.OnModelLoaded (importResult, threeObject);
                this.SetLibraryModel (libraryModel);
                let importedExtension = GetFileExtension (importResult.mainFile);
                HandleEvent ('model_loaded', importedExtension);
            },
            onRender : () =>
            {
                this.viewer.Render ();
            },
            onError : (importError) =>
            {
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
        });
    }

    ClearHashIfNotOnlyUrlList ()
    {
        let importer = this.modelLoaderUI.GetImporter ();
        let isOnlyUrl = importer.GetFileList ().IsOnlyUrlSource ();
        if (!isOnlyUrl && this.hashHandler.HasHash ()) {
            this.hashHandler.SkipNextEventHandler ();
            this.hashHandler.ClearHash ();
        }
    }

    UpdateEdgeDisplay ()
    {
        this.settings.SaveToCookies ();
        this.viewer.SetEdgeSettings (this.settings.edgeSettings);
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
        this.navigator.SetSelection (null);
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
            this.navigator.SetSelection (null);
        }
        this.componentDragController.SetActive (isActive);
    }

    ResetComponentPositions ()
    {
        this.componentDragController.Reset ();
        this.UpdateMoveButton ();
    }

    UpdateMoveButton ()
    {
        this.panelHost.GetButton ('move').SetActive (this.viewer.HasComponentTranslations ());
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
                this.navigator.SetSelection (null);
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
    }

    InitViewer ()
    {
        let canvas = AddDomElement (this.parameters.viewerDiv, 'canvas');
        this.viewer.Init (canvas);
        this.viewer.SetEdgeSettings (this.settings.edgeSettings);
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
        let showEdges = this.settings.edgeSettings.showEdges;
        return [
            {
                name : Loc ('Shaded with edges'),
                checked : showEdges,
                onClick : () => {
                    this.SetShowEdges (true);
                }
            },
            {
                name : Loc ('Shaded'),
                checked : !showEdges,
                onClick : () => {
                    this.SetShowEdges (false);
                }
            }
        ];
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

    SetShowEdges (showEdges)
    {
        this.settings.edgeSettings.showEdges = showEdges;
        this.sidebar.UpdateControlsStatus ();
        HandleEvent ('edge_display_changed', showEdges ? 'on' : 'off');
        this.UpdateEdgeDisplay ();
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
                ...this.GetViewSettingsItems ()
            ];
        });
        let fullscreenButton = AddButton (this.toolbar, 'fullscreen', Loc ('Full screen'), ['only_on_model'], () => {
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

        this.navigator.Init ({
            fitMeshToWindow : (meshInstanceId) => {
                this.FitMeshToWindow (meshInstanceId);
            },
            fitMeshesToWindow : (meshInstanceIdSet) => {
                this.FitMeshesToWindow (meshInstanceIdSet);
            },
            getMaterialsForMesh : (meshInstanceId) => {
                return GetMaterialsForMesh (this.viewer, this.model, meshInstanceId);
            },
            onMeshVisibilityChanged : () => {
                this.UpdateMeshesVisibility ();
            },
            onMeshSelectionChanged : () => {
                this.UpdateMeshesSelection ();
            },
            onSelectionCleared : () => {
                this.sidebar.AddObject3DProperties (this.model, this.model);
            },
            onMeshSelected : (meshInstanceId) => {
                let meshInstance = this.model.GetMeshInstance (meshInstanceId);
                this.sidebar.AddObject3DProperties (this.model, meshInstance);
            },
            onMaterialSelected : (materialIndex) => {
                this.sidebar.AddMaterialProperties (this.model.GetMaterial (materialIndex));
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
