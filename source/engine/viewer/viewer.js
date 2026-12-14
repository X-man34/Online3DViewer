import { AddCoord3D, Coord3D, CoordDistance3D, SubCoord3D } from '../geometry/coord3d.js';
import { DegRad, Direction, IsEqual } from '../geometry/geometry.js';
import { ColorComponentToFloat } from '../model/color.js';
import { CreateHighlightMaterials, ShadingType } from '../threejs/threeutils.js';
import { Camera, NavigationMode, ProjectionMode } from './camera.js';
import { GetDomElementInnerDimensions } from './domutils.js';
import { Navigation } from './navigation.js';
import { ShadingModel } from './shadingmodel.js';
import { ViewerModel, ViewerMainModel } from './viewermodel.js';
import { OutlineDepthLayer, OutlineMaskLayer, OutlineRenderer } from './outlinerenderer.js';

import * as THREE from 'three';

export function GetDefaultCamera (direction)
{
    let fieldOfView = 45.0;
    if (direction === Direction.X) {
        return new Camera (
            new Coord3D (2.0, -3.0, 1.5),
            new Coord3D (0.0, 0.0, 0.0),
            new Coord3D (1.0, 0.0, 0.0),
            fieldOfView
        );
    } else if (direction === Direction.Y) {
        return new Camera (
            new Coord3D (-1.5, 2.0, 3.0),
            new Coord3D (0.0, 0.0, 0.0),
            new Coord3D (0.0, 1.0, 0.0),
            fieldOfView
        );
    } else if (direction === Direction.Z) {
        return new Camera (
            new Coord3D (-1.5, -3.0, 2.0),
            new Coord3D (0.0, 0.0, 0.0),
            new Coord3D (0.0, 0.0, 1.0),
            fieldOfView
        );
    }
    return null;
}

/**
 * Standard view directions, named like the views of CAD programs.
 * @enum
 */
export const StandardView =
{
    /** Looking at the front of the model. */
    Front : 1,
    /** Looking at the back of the model. */
    Back : 2,
    /** Looking at the left side of the model. */
    Left : 3,
    /** Looking at the right side of the model. */
    Right : 4,
    /** Looking down at the model. */
    Top : 5,
    /** Looking up at the model. */
    Bottom : 6,
    /** Looking at the front, right and top of the model. */
    Isometric : 7
};

/**
 * How the faces of the model are drawn. Edges are set separately with {@link EdgeSettings}.
 * @enum
 */
export const DisplayMode =
{
    /** Faces are shaded. */
    Shaded : 1,
    /** Faces are shaded, and edges are meant to be shown. */
    ShadedWithEdges : 2,
    /** Faces hide what is behind them, but only the edges are drawn. */
    HiddenLinesRemoved : 3,
    /** Only the edges are drawn, and every edge shows, even the ones behind faces. */
    Wireframe : 4
};

/**
 * Returns true if the display mode draws edges.
 * @param {DisplayMode} displayMode The display mode.
 * @returns {boolean}
 */
export function DisplayModeHasEdges (displayMode)
{
    return displayMode !== DisplayMode.Shaded;
}

/**
 * Returns the direction from the center to the eye and the up vector of a standard view.
 * @param {StandardView} view The standard view.
 * @param {Direction} upDirection The up direction of the model.
 * @returns {{eyeDirection: Coord3D, up: Coord3D}}
 */
export function GetStandardViewDirections (view, upDirection)
{
    let isZUp = (upDirection === Direction.Z);
    let up = isZUp ? new Coord3D (0.0, 0.0, 1.0) : new Coord3D (0.0, 1.0, 0.0);
    let front = isZUp ? new Coord3D (0.0, -1.0, 0.0) : new Coord3D (0.0, 0.0, 1.0);
    let right = new Coord3D (1.0, 0.0, 0.0);

    let eyeDirection = null;
    let viewUp = up.Clone ();
    if (view === StandardView.Front) {
        eyeDirection = front.Clone ();
    } else if (view === StandardView.Back) {
        eyeDirection = front.Clone ().MultiplyScalar (-1.0);
    } else if (view === StandardView.Left) {
        eyeDirection = right.Clone ().MultiplyScalar (-1.0);
    } else if (view === StandardView.Right) {
        eyeDirection = right.Clone ();
    } else if (view === StandardView.Top) {
        eyeDirection = up.Clone ();
        viewUp = front.Clone ().MultiplyScalar (-1.0);
    } else if (view === StandardView.Bottom) {
        eyeDirection = up.Clone ().MultiplyScalar (-1.0);
        viewUp = front.Clone ();
    } else {
        eyeDirection = AddCoord3D (AddCoord3D (front, right), up).Normalize ();
    }
    return {
        eyeDirection : eyeDirection,
        up : viewUp
    };
}

export function TraverseThreeObject (object, processor)
{
    if (!processor (object)) {
        return false;
    }
    for (let child of object.children) {
        if (!TraverseThreeObject (child, processor)) {
            return false;
        }
    }
    return true;
}

export function GetShadingTypeOfObject (mainObject)
{
    let shadingType = null;
    TraverseThreeObject (mainObject, (obj) => {
        if (obj.isMesh) {
            const materials = Array.isArray (obj.material) ? obj.material : [obj.material];
            for (const material of materials) {
                if (material.type === 'MeshPhongMaterial') {
                    shadingType = ShadingType.Phong;
                } else if (material.type === 'MeshStandardMaterial') {
                    shadingType = ShadingType.Physical;
                }
                return false;
            }
        }
        return true;
    });
    return shadingType;
}

export class CameraValidator
{
    constructor ()
    {
        this.eyeCenterDistance = 0.0;
        this.forceUpdate = true;
    }

    ForceUpdate ()
    {
        this.forceUpdate = true;
    }

    ValidatePerspective ()
    {
        if (this.forceUpdate) {
            this.forceUpdate = false;
            return false;
        }
        return true;
    }

    ValidateOrthographic (eyeCenterDistance)
    {
        if (this.forceUpdate || !IsEqual (this.eyeCenterDistance, eyeCenterDistance)) {
            this.eyeCenterDistance = eyeCenterDistance;
            this.forceUpdate = false;
            return false;
        }
        return true;
    }
}

export class UpVector
{
    constructor ()
    {
        this.direction = Direction.Y;
        this.isFixed = true;
        this.isFlipped = false;
    }

    SetDirection (newDirection, oldCamera)
    {
        this.direction = newDirection;
        this.isFlipped = false;

        let defaultCamera = GetDefaultCamera (this.direction);
        let defaultDir = SubCoord3D (defaultCamera.eye, defaultCamera.center);

        let distance = CoordDistance3D (oldCamera.center, oldCamera.eye);
        let newEye = oldCamera.center.Clone ().Offset (defaultDir, distance);

        let newCamera = oldCamera.Clone ();
        if (this.direction === Direction.X) {
            newCamera.up = new Coord3D (1.0, 0.0, 0.0);
            newCamera.eye = newEye;
        } else if (this.direction === Direction.Y) {
            newCamera.up = new Coord3D (0.0, 1.0, 0.0);
            newCamera.eye = newEye;
        } else if (this.direction === Direction.Z) {
            newCamera.up = new Coord3D (0.0, 0.0, 1.0);
            newCamera.eye = newEye;
        }
        return newCamera;
    }

    SetFixed (isFixed, oldCamera)
    {
        this.isFixed = isFixed;
        if (this.isFixed) {
            return this.SetDirection (this.direction, oldCamera);
        }
        return null;
    }

    Flip (oldCamera)
    {
        this.isFlipped = !this.isFlipped;
        let newCamera = oldCamera.Clone ();
        newCamera.up.MultiplyScalar (-1.0);
        return newCamera;
    }
}

export class Viewer
{
    constructor ()
    {
        THREE.ColorManagement.enabled = false;

        this.canvas = null;
        this.renderer = null;
        this.scene = null;
        this.mainModel = null;
        this.extraModel = null;
        this.camera = null;
        this.projectionMode = null;
        this.cameraValidator = null;
        this.shadingModel = null;
        this.navigation = null;
        this.upVector = null;
        this.axisTriad = null;
        this.outlineRenderer = null;
        this.hasOutline = false;
        this.displayMode = DisplayMode.Shaded;
        this.settings = {
            animationSteps : 40
        };
    }

    Init (canvas)
    {
        this.canvas = canvas;
        this.canvas.id = 'viewer';

        let parameters = {
            canvas : this.canvas,
            antialias : true,
            stencil : true
        };

        this.renderer = new THREE.WebGLRenderer (parameters);
        this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
        this.renderer.localClippingEnabled = true;

        if (window.devicePixelRatio) {
            this.renderer.setPixelRatio (window.devicePixelRatio);
        }
        this.renderer.setClearColor ('#ffffff', 1.0);
        this.renderer.setSize (this.canvas.width, this.canvas.height);

        this.scene = new THREE.Scene ();
        this.mainModel = new ViewerMainModel (this.scene);
        this.extraModel = new ViewerModel (this.scene);

        this.InitNavigation ();
        this.InitShading ();
        this.InitAxisTriad ();
        this.outlineRenderer = new OutlineRenderer ();

        this.Render ();
    }

    SetMouseClickHandler (onMouseClick)
    {
        this.navigation.SetMouseClickHandler (onMouseClick);
    }

    SetMouseMoveHandler (onMouseMove)
    {
        this.navigation.SetMouseMoveHandler (onMouseMove);
    }

    SetMouseDragHandler (mouseDragHandler)
    {
        this.navigation.SetMouseDragHandler (mouseDragHandler);
    }

    SetContextMenuHandler (onContext)
    {
        this.navigation.SetContextMenuHandler (onContext);
    }

    SetEdgeSettings (edgeSettings)
    {
        let newEdgeSettings = edgeSettings.Clone ();
        this.mainModel.SetEdgeSettings (newEdgeSettings);
        this.Render ();
    }

    SetEnvironmentMapSettings (environmentSettings)
    {
        let newEnvironmentSettings = environmentSettings.Clone ();
        this.shadingModel.SetEnvironmentMapSettings (newEnvironmentSettings, () => {
            this.Render ();
        });
        this.shadingModel.UpdateShading ();
        this.Render ();
    }

    SetSectionSettings (sectionSettings)
    {
        this.mainModel.SetSectionSettings (sectionSettings);
        this.Render ();
    }

    GetSectionSettings ()
    {
        return this.mainModel.GetSectionSettings ();
    }

    SetBackgroundColor (color)
    {
        let bgColor = new THREE.Color (
            ColorComponentToFloat (color.r),
            ColorComponentToFloat (color.g),
            ColorComponentToFloat (color.b)
        );
        let alpha = ColorComponentToFloat (color.a);
        this.renderer.setClearColor (bgColor, alpha);
        this.Render ();
    }

    GetCanvas ()
    {
        return this.canvas;
    }

    GetCamera ()
    {
        return this.navigation.GetCamera ();
    }

    GetProjectionMode ()
    {
        return this.projectionMode;
    }

    SetCamera (camera)
    {
        this.navigation.SetCamera (camera);
        this.cameraValidator.ForceUpdate ();
        this.Render ();
    }

    SetProjectionMode (projectionMode)
    {
        if (this.projectionMode === projectionMode) {
            return;
        }

        this.scene.remove (this.camera);
        if (projectionMode === ProjectionMode.Perspective) {
            this.camera = new THREE.PerspectiveCamera (45.0, 1.0, 0.1, 1000.0);
        } else if (projectionMode === ProjectionMode.Orthographic) {
			this.camera = new THREE.OrthographicCamera (-1.0, 1.0, 1.0, -1.0, 0.1, 1000.0);
        }
        this.scene.add (this.camera);

        this.projectionMode = projectionMode;
        this.shadingModel.SetProjectionMode (projectionMode);
        this.cameraValidator.ForceUpdate ();

        this.AdjustClippingPlanes ();
        this.Render ();
    }

    Resize (width, height)
    {
        let innerSize = GetDomElementInnerDimensions (this.canvas, width, height);
        this.ResizeRenderer (innerSize.width, innerSize.height);
    }

    ResizeRenderer (width, height)
    {
        if (window.devicePixelRatio) {
            this.renderer.setPixelRatio (window.devicePixelRatio);
        }
        this.renderer.setSize (width, height);
        this.cameraValidator.ForceUpdate ();
        this.Render ();
    }

    FitSphereToWindow (boundingSphere, animation)
    {
        if (boundingSphere === null) {
            return;
        }
        let center = new Coord3D (boundingSphere.center.x, boundingSphere.center.y, boundingSphere.center.z);
        let radius = boundingSphere.radius;

        let newCamera = this.navigation.GetFitToSphereCamera (center, radius);
        this.navigation.MoveCamera (newCamera, animation ? this.settings.animationSteps : 0);
    }

    /**
     * Moves the camera to a standard view and fits the given sphere to the window.
     * @param {StandardView} view The standard view.
     * @param {THREE.Sphere} boundingSphere The sphere to fit.
     * @param {boolean} animation Animate the camera movement.
     */
    SetStandardView (view, boundingSphere, animation)
    {
        if (boundingSphere === null) {
            return;
        }
        let directions = GetStandardViewDirections (view, this.upVector.direction);
        let center = new Coord3D (boundingSphere.center.x, boundingSphere.center.y, boundingSphere.center.z);
        let oldCamera = this.navigation.GetCamera ();
        let fieldOfView = oldCamera.fov / 2.0;
        if (this.canvas.width < this.canvas.height) {
            fieldOfView = fieldOfView * this.canvas.width / this.canvas.height;
        }
        let distance = boundingSphere.radius / Math.sin (fieldOfView * DegRad);
        if (IsEqual (distance, 0.0)) {
            distance = 1.0;
        }
        let newCamera = new Camera (
            center.Clone ().Offset (directions.eyeDirection, distance),
            center,
            directions.up,
            oldCamera.fov
        );
        this.navigation.MoveCamera (newCamera, animation ? this.settings.animationSteps : 0);
        this.Render ();
    }

    AdjustClippingPlanes ()
    {
        let boundingSphere = this.GetBoundingSphere ((meshUserData) => {
            return true;
        });
        this.AdjustClippingPlanesToSphere (boundingSphere);
    }

    AdjustClippingPlanesToSphere (boundingSphere)
    {
        if (boundingSphere === null) {
            return;
        }
        if (boundingSphere.radius < 10.0) {
            this.camera.near = 0.01;
            this.camera.far = 100.0;
        } else if (boundingSphere.radius < 100.0) {
            this.camera.near = 0.1;
            this.camera.far = 1000.0;
        } else if (boundingSphere.radius < 1000.0) {
            this.camera.near = 10.0;
            this.camera.far = 10000.0;
        } else {
            this.camera.near = 100.0;
            this.camera.far = 1000000.0;
        }

        this.cameraValidator.ForceUpdate ();
        this.Render ();
    }

    GetNavigationMode ()
    {
        return this.navigation.GetNavigationMode ();
    }

    SetNavigationMode (navigationMode)
    {
        let oldCamera = this.navigation.GetCamera ();
        let newCamera = this.upVector.SetFixed (navigationMode === NavigationMode.FixedUpVector, oldCamera);
        this.navigation.SetNavigationMode (navigationMode);
        if (newCamera !== null) {
            this.navigation.MoveCamera (newCamera, this.settings.animationSteps);
        }
        this.Render ();
    }

    SetUpVector (upDirection, animate)
    {
        let oldCamera = this.navigation.GetCamera ();
        let newCamera = this.upVector.SetDirection (upDirection, oldCamera);
        let animationSteps = animate ? this.settings.animationSteps : 0;
        this.navigation.MoveCamera (newCamera, animationSteps);
        this.Render ();
    }

    /**
     * Returns the up direction of the camera.
     * @returns {Direction}
     */
    GetUpDirection ()
    {
        return this.upVector.direction;
    }

    FlipUpVector ()
    {
        let oldCamera = this.navigation.GetCamera ();
        let newCamera = this.upVector.Flip (oldCamera);
        this.navigation.MoveCamera (newCamera, 0);
        this.Render ();
    }

    GetMouseRay (mouseCoords)
    {
        let canvasSize = this.GetCanvasSize ();
        let mousePos = new THREE.Vector2 ();
        mousePos.x = (mouseCoords.x / canvasSize.width) * 2 - 1;
        mousePos.y = -(mouseCoords.y / canvasSize.height) * 2 + 1;

        let raycaster = new THREE.Raycaster ();
        raycaster.setFromCamera (mousePos, this.camera);
        return raycaster.ray.clone ();
    }

    GetCameraViewDirection ()
    {
        return this.camera.getWorldDirection (new THREE.Vector3 ()).normalize ();
    }

    GetComponentTranslation (meshInstanceId)
    {
        return this.mainModel.GetComponentTranslation (meshInstanceId);
    }

    SetComponentTranslation (meshInstanceId, translation)
    {
        this.mainModel.SetComponentTranslation (meshInstanceId, translation);
        this.Render ();
    }

    SetComponentTranslations (items)
    {
        this.mainModel.SetComponentTranslations (items);
        this.Render ();
    }

    ResetComponentTranslations ()
    {
        this.mainModel.ResetComponentTranslations ();
        this.Render ();
    }

    HasComponentTranslations ()
    {
        return this.mainModel.HasComponentTranslations ();
    }

    // The centre of each part where it was loaded, ignoring any moves. Returns a list of
    // { meshInstanceId, center } items.
    GetComponentCenters ()
    {
        let boxes = new Map ();
        this.mainModel.UpdateWorldMatrix ();
        this.mainModel.EnumerateMeshesAndLines ((mesh) => {
            if (mesh.userData.originalMeshInstance === undefined) {
                return;
            }
            let meshInstanceId = mesh.userData.originalMeshInstance.id;
            let key = meshInstanceId.GetKey ();
            let box = new THREE.Box3 ().setFromObject (mesh);
            if (box.isEmpty ()) {
                return;
            }
            if (boxes.has (key)) {
                boxes.get (key).box.union (box);
            } else {
                boxes.set (key, {
                    meshInstanceId : meshInstanceId,
                    box : box
                });
            }
        });
        let result = [];
        for (let item of boxes.values ()) {
            let center = item.box.getCenter (new THREE.Vector3 ());
            center.sub (this.GetComponentTranslation (item.meshInstanceId));
            result.push ({
                meshInstanceId : item.meshInstanceId,
                center : center
            });
        }
        return result;
    }

    Render ()
    {
        let navigationCamera = this.navigation.GetCamera ();

        this.camera.position.set (navigationCamera.eye.x, navigationCamera.eye.y, navigationCamera.eye.z);
        this.camera.up.set (navigationCamera.up.x, navigationCamera.up.y, navigationCamera.up.z);
        this.camera.lookAt (new THREE.Vector3 (navigationCamera.center.x, navigationCamera.center.y, navigationCamera.center.z));

        if (this.projectionMode === ProjectionMode.Perspective) {
            if (!this.cameraValidator.ValidatePerspective ()) {
                this.camera.aspect = this.canvas.width / this.canvas.height;
                this.camera.fov = navigationCamera.fov;
                this.camera.updateProjectionMatrix ();
            }
        } else if (this.projectionMode === ProjectionMode.Orthographic) {
            let eyeCenterDistance = CoordDistance3D (navigationCamera.eye, navigationCamera.center);
            if (!this.cameraValidator.ValidateOrthographic (eyeCenterDistance)) {
                let aspect = this.canvas.width / this.canvas.height;
                let eyeCenterDistance = CoordDistance3D (navigationCamera.eye, navigationCamera.center);
                let frustumHalfHeight = eyeCenterDistance * Math.tan (0.5 * navigationCamera.fov * DegRad);
                this.camera.left = -frustumHalfHeight * aspect;
                this.camera.right = frustumHalfHeight * aspect;
                this.camera.top = frustumHalfHeight;
                this.camera.bottom = -frustumHalfHeight;
                this.camera.updateProjectionMatrix ();
            }
        }

        this.shadingModel.UpdateByCamera (navigationCamera);
        this.renderer.render (this.scene, this.camera);
        if (this.hasOutline) {
            this.outlineRenderer.Render (this.renderer, this.scene, this.camera, this.mainModel.GetClippingPlanes ());
        }
        this.RenderAxisTriad ();
    }

    SetMainObject (object)
    {
        this.hasOutline = false;
        const shadingType = GetShadingTypeOfObject (object);
        this.mainModel.SetMainObject (object);
        this.shadingModel.SetShadingType (shadingType);
        this.ApplyDisplayModeToMeshes ();

        this.Render ();
    }

    AddExtraObject (object)
    {
        this.extraModel.AddObject (object);
        this.Render ();
    }

    Clear ()
    {
        this.hasOutline = false;
        this.mainModel.Clear ();
        this.extraModel.Clear ();
        this.Render ();
    }

    ClearExtra ()
    {
        this.extraModel.Clear ();
        this.Render ();
    }

    SetMeshesVisibility (isVisible)
    {
        this.mainModel.EnumerateMeshesAndLines ((mesh) => {
            let visible = isVisible (mesh.userData);
            if (mesh.visible !== visible) {
                mesh.visible = visible;
            }
        });
        this.mainModel.EnumerateEdges ((edge) => {
            let visible = isVisible (edge.userData);
            if (edge.visible !== visible) {
                edge.visible = visible;
            }
        });
        this.mainModel.UpdateSectionClipping ();
        this.Render ();
    }

    GetDisplayMode ()
    {
        return this.displayMode;
    }

    /**
     * Sets how faces are drawn. Edges are not changed: show them with SetEdgeSettings for the
     * modes where {@link DisplayModeHasEdges} is true.
     * @param {DisplayMode} displayMode The display mode.
     */
    SetDisplayMode (displayMode)
    {
        this.displayMode = displayMode;
        this.ApplyDisplayModeToMeshes ();
        this.Render ();
    }

    ApplyDisplayModeToMeshes ()
    {
        // Hidden lines removed: faces fill the depth buffer but are not drawn, so they hide the
        // edges behind them. Wireframe: faces are not drawn at all.
        let edgesOnly = (this.displayMode === DisplayMode.HiddenLinesRemoved || this.displayMode === DisplayMode.Wireframe);
        let hideNothing = (this.displayMode === DisplayMode.Wireframe);
        let ApplyToMaterials = (materials) => {
            if (materials === null || materials === undefined) {
                return;
            }
            let materialArray = Array.isArray (materials) ? materials : [materials];
            for (let material of materialArray) {
                if (material.userData.ovDepthWrite === undefined) {
                    material.userData.ovDepthWrite = material.depthWrite;
                }
                material.colorWrite = !edgesOnly;
                material.depthWrite = hideNothing ? false : material.userData.ovDepthWrite;
            }
        };
        this.mainModel.EnumerateMeshesAndLines ((mesh) => {
            if (!mesh.isMesh) {
                return;
            }
            ApplyToMaterials (mesh.material);
            ApplyToMaterials (mesh.userData.threeMaterials);
            ApplyToMaterials (mesh.userData.opaqueMaterials);
        });
    }

    SetMeshesHighlight (highlightColor, isHighlighted)
    {
        let withPolygonOffset = this.mainModel.HasLinesOrEdges ();
        this.mainModel.EnumerateMeshesAndLines ((mesh) => {
            let highlighted = isHighlighted (mesh.userData);
            if (highlighted) {
                if (mesh.userData.threeMaterials === null) {
                    mesh.userData.threeMaterials = mesh.material;
                    mesh.material = CreateHighlightMaterials (mesh.userData.threeMaterials, highlightColor, withPolygonOffset);
                }
            } else {
                if (mesh.userData.threeMaterials !== null) {
                    mesh.material = mesh.userData.threeMaterials;
                    mesh.userData.threeMaterials = null;
                }
            }
        });
        this.mainModel.UpdateSectionClipping ();
        if (this.displayMode !== DisplayMode.Shaded && this.displayMode !== DisplayMode.ShadedWithEdges) {
            this.ApplyDisplayModeToMeshes ();
        }

        this.Render ();
    }

    /**
     * Draws an outline around the visible part of some meshes, and keeps their own colors.
     * @param {RGBColor} outlineColor The color of the outline.
     * @param {function(object): boolean} isOutlined Gets the user data of a mesh, and returns
     * if it needs an outline.
     */
    SetMeshesOutline (outlineColor, isOutlined)
    {
        this.hasOutline = false;
        this.outlineRenderer.SetColor (outlineColor);
        this.mainModel.EnumerateMeshesAndLines ((mesh) => {
            // A see-through part must not hide the outline of the parts behind it.
            if (mesh.userData.opaqueMaterials) {
                mesh.layers.disable (OutlineDepthLayer);
            } else {
                mesh.layers.enable (OutlineDepthLayer);
            }
            if (isOutlined (mesh.userData)) {
                mesh.layers.enable (OutlineMaskLayer);
                this.hasOutline = true;
            } else {
                mesh.layers.disable (OutlineMaskLayer);
            }
        });
        this.Render ();
    }

    /**
     * Makes some meshes see-through, and the others opaque again.
     * @param {number} opacity The opacity of the see-through meshes, between 0.0 and 1.0.
     * @param {function(object): boolean} isTransparent Gets the user data of a mesh, and returns
     * if it should be see-through.
     */
    SetMeshesTransparency (opacity, isTransparent)
    {
        function CreateTransparentMaterial (material)
        {
            let transparentMaterial = material.clone ();
            transparentMaterial.transparent = true;
            transparentMaterial.opacity = material.opacity * opacity;
            transparentMaterial.depthWrite = false;
            transparentMaterial.userData.ovDepthWrite = false;
            return transparentMaterial;
        }

        function DisposeMaterials (materials)
        {
            if (Array.isArray (materials)) {
                for (let material of materials) {
                    material.dispose ();
                }
            } else {
                materials.dispose ();
            }
        }

        this.mainModel.EnumerateMeshes ((mesh) => {
            let transparent = isTransparent (mesh.userData);
            let isCurrentlyTransparent = (mesh.userData.opaqueMaterials !== undefined && mesh.userData.opaqueMaterials !== null);
            if (transparent && !isCurrentlyTransparent) {
                mesh.userData.opaqueMaterials = mesh.material;
                if (Array.isArray (mesh.material)) {
                    mesh.material = mesh.material.map (CreateTransparentMaterial);
                } else {
                    mesh.material = CreateTransparentMaterial (mesh.material);
                }
                mesh.layers.disable (OutlineDepthLayer);
            } else if (!transparent && isCurrentlyTransparent) {
                DisposeMaterials (mesh.material);
                mesh.material = mesh.userData.opaqueMaterials;
                mesh.userData.opaqueMaterials = null;
                mesh.layers.enable (OutlineDepthLayer);
            }
        });
        this.mainModel.UpdateSectionClipping ();
        this.Render ();
    }

    GetMeshUserDataUnderMouse (intersectionMode, mouseCoords)
    {
        let intersection = this.GetMeshIntersectionUnderMouse (intersectionMode, mouseCoords);
        if (intersection === null) {
            return null;
        }
        return intersection.object.userData;
    }

    GetMeshIntersectionUnderMouse (intersectionMode, mouseCoords)
    {
        let canvasSize = this.GetCanvasSize ();
        let intersection = this.mainModel.GetMeshIntersectionUnderMouse (intersectionMode, mouseCoords, this.camera, canvasSize.width, canvasSize.height);
        if (intersection === null) {
            return null;
        }
        return intersection;
    }

    GetBoundingBox (needToProcess)
    {
        return this.mainModel.GetBoundingBox (needToProcess);
    }

    GetBoundingSphere (needToProcess)
    {
        return this.mainModel.GetBoundingSphere (needToProcess);
    }

    EnumerateMeshesAndLinesUserData (enumerator)
    {
        this.mainModel.EnumerateMeshesAndLines ((mesh) => {
            enumerator (mesh.userData);
        });
    }

    InitNavigation ()
    {
        let camera = GetDefaultCamera (Direction.Y);
        this.camera = new THREE.PerspectiveCamera (45.0, 1.0, 0.1, 1000.0);
        this.projectionMode = ProjectionMode.Perspective;
        this.cameraValidator = new CameraValidator ();
        this.scene.add (this.camera);

        let canvasElem = this.renderer.domElement;
        this.navigation = new Navigation (canvasElem, camera, {
            onUpdate : () => {
                this.Render ();
            }
        });

        this.upVector = new UpVector ();
    }

    InitShading  ()
    {
        this.shadingModel = new ShadingModel (this.scene);
    }

    InitAxisTriad ()
    {
        function CreateAxisLabel (text, color, position)
        {
            let canvas = document.createElement ('canvas');
            canvas.width = 96;
            canvas.height = 96;
            let context = canvas.getContext ('2d');
            context.font = 'bold 58px Arial';
            context.textAlign = 'center';
            context.textBaseline = 'middle';
            context.fillStyle = color;
            context.fillText (text, 48, 48);

            let texture = new THREE.CanvasTexture (canvas);
            let material = new THREE.SpriteMaterial ({
                map : texture,
                transparent : true,
                depthTest : false,
                depthWrite : false
            });
            let sprite = new THREE.Sprite (material);
            sprite.position.copy (position);
            sprite.scale.set (0.36, 0.36, 0.36);
            return sprite;
        }

        let scene = new THREE.Scene ();
        let camera = new THREE.OrthographicCamera (-1.2, 1.2, 1.2, -1.2, 0.1, 10.0);
        camera.position.set (0.0, 0.0, 4.0);
        camera.lookAt (new THREE.Vector3 (0.0, 0.0, 0.0));

        let root = new THREE.Object3D ();
        root.add (new THREE.AxesHelper (0.75));
        root.add (CreateAxisLabel ('X', '#ff3333', new THREE.Vector3 (0.98, 0.0, 0.0)));
        root.add (CreateAxisLabel ('Y', '#33aa33', new THREE.Vector3 (0.0, 0.98, 0.0)));
        root.add (CreateAxisLabel ('Z', '#3366ff', new THREE.Vector3 (0.0, 0.0, 0.98)));
        scene.add (root);

        this.axisTriad = {
            scene : scene,
            camera : camera,
            root : root
        };
    }

    RenderAxisTriad ()
    {
        if (this.axisTriad === null) {
            return;
        }

        let canvasSize = this.GetCanvasSize ();
        let viewportSize = Math.min (100, canvasSize.width / 4.0, canvasSize.height / 4.0);
        if (viewportSize < 40) {
            return;
        }

        this.axisTriad.root.quaternion.copy (this.camera.quaternion).invert ();

        let oldAutoClear = this.renderer.autoClear;
        this.renderer.clearDepth ();
        this.renderer.autoClear = false;
        this.renderer.setScissorTest (true);
        this.renderer.setScissor (10, 10, viewportSize, viewportSize);
        this.renderer.setViewport (10, 10, viewportSize, viewportSize);
        this.renderer.render (this.axisTriad.scene, this.axisTriad.camera);
        this.renderer.setScissorTest (false);
        this.renderer.setViewport (0, 0, canvasSize.width, canvasSize.height);
        this.renderer.autoClear = oldAutoClear;
    }

    GetShadingType ()
    {
        return this.shadingModel.type;
    }

    GetImageSize ()
    {
        let originalSize = new THREE.Vector2 ();
        this.renderer.getSize (originalSize);
        return {
            width : parseInt (originalSize.x, 10),
            height : parseInt (originalSize.y, 10)
        };
    }

    GetCanvasSize ()
    {
        let width = this.canvas.width;
        let height = this.canvas.height;
        if (window.devicePixelRatio) {
            width /= window.devicePixelRatio;
            height /= window.devicePixelRatio;
        }
        return {
            width : width,
            height : height
        };
    }

    GetImageAsDataUrl (width, height, isTransparent)
    {
        let originalSize = this.GetImageSize ();
        let renderWidth = width;
        let renderHeight = height;
        if (window.devicePixelRatio) {
            renderWidth /= window.devicePixelRatio;
            renderHeight /= window.devicePixelRatio;
        }
        let clearAlpha = this.renderer.getClearAlpha ();
        if (isTransparent) {
            this.renderer.setClearAlpha (0.0);
        }
        this.ResizeRenderer (renderWidth, renderHeight);
        this.Render ();
        let url = this.renderer.domElement.toDataURL ();
        this.ResizeRenderer (originalSize.width, originalSize.height);
        this.renderer.setClearAlpha (clearAlpha);
        return url;
    }

    Destroy ()
    {
        this.Clear ();
        this.outlineRenderer.Dispose ();
        this.renderer.dispose ();
    }
}
