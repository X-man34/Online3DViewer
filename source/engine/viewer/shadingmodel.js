import { SubCoord3D } from '../geometry/coord3d.js';
import { ProjectionMode } from '../viewer/camera.js';
import { ShadingType } from '../threejs/threeutils.js';

import * as THREE from 'three';

/**
 * Environment settings object.
 */
export class EnvironmentSettings
{
    /**
     * @param {string[]} textureNames Urls of the environment map images in this order:
     * posx, negx, posy, negy, posz, negz.
     * @param {boolean} backgroundIsEnvMap Use the environment map as background.
     */
    constructor (textureNames, backgroundIsEnvMap)
    {
        this.textureNames = textureNames;
        this.backgroundIsEnvMap = backgroundIsEnvMap;
    }

    /**
     * Creates a clone of the object.
     * @returns {EnvironmentSettings}
     */
    Clone ()
    {
        let textureNames = null;
        if (this.textureNames !== null) {
            textureNames = [];
            for (let textureName of this.textureNames) {
                textureNames.push (textureName);
            }
        }
        return new EnvironmentSettings (textureNames, this.backgroundIsEnvMap);
    }
}

export class ShadingModel
{
    constructor (scene)
    {
        this.scene = scene;

        this.type = ShadingType.Phong;
        this.projectionMode = ProjectionMode.Perspective;
        this.ambientLight = new THREE.AmbientLight (0xffffff);
        this.hemisphereLight = new THREE.HemisphereLight (0xffffff, 0x888888);
        this.directionalLight = new THREE.DirectionalLight (0xffffff);
        this.fillLight = new THREE.DirectionalLight (0xffffff);
        this.lowerFillLight = new THREE.DirectionalLight (0xffffff);
        this.sideFillLight = new THREE.DirectionalLight (0xffffff);
        this.environmentSettings = new EnvironmentSettings (null, false);
        this.environment = null;

        this.scene.add (this.ambientLight);
        this.scene.add (this.hemisphereLight);
        this.scene.add (this.directionalLight);
        this.scene.add (this.fillLight);
        this.scene.add (this.lowerFillLight);
        this.scene.add (this.sideFillLight);
        this.UpdateShading ();
    }

    SetShadingType (type)
    {
        this.type = type;
        this.UpdateShading ();
    }

    SetProjectionMode (projectionMode)
    {
        this.projectionMode = projectionMode;
        this.UpdateShading ();
    }

    UpdateShading ()
    {
        // The light reaching a surface that faces the camera must add up to about 1.0,
        // otherwise light colors turn into pure white and the shape gets invisible.
        if (this.type === ShadingType.Phong) {
            this.SetLightIntensities (0.4, 0.1, 0.4, 0.05, 0.05, 0.05);
            this.scene.environment = null;
        } else if (this.type === ShadingType.Physical) {
            // Most of the light comes from the environment map.
            this.SetLightIntensities (0.0, 0.0, 0.2, 0.03, 0.03, 0.03);
            this.scene.environment = this.environment;
            this.scene.environmentIntensity = 0.85;
        }
        if (this.environmentSettings.backgroundIsEnvMap && this.projectionMode === ProjectionMode.Perspective) {
            this.scene.background = this.environment;
        } else {
            this.scene.background = null;
        }
    }

    SetLightIntensities (ambient, hemisphere, directional, fill, lowerFill, sideFill)
    {
        this.ambientLight.intensity = ambient * Math.PI;
        this.hemisphereLight.intensity = hemisphere * Math.PI;
        this.directionalLight.intensity = directional * Math.PI;
        this.fillLight.intensity = fill * Math.PI;
        this.lowerFillLight.intensity = lowerFill * Math.PI;
        this.sideFillLight.intensity = sideFill * Math.PI;
    }

    SetEnvironmentMapSettings (environmentSettings, onLoaded)
    {
        let loader = new THREE.CubeTextureLoader ();
        this.environment = loader.load (environmentSettings.textureNames, (texture) => {
            texture.colorSpace = THREE.LinearSRGBColorSpace;
            onLoaded ();
        });
        this.environmentSettings = environmentSettings;
    }

    UpdateByCamera (camera)
    {
        const lightDir = SubCoord3D (camera.eye, camera.center);
        this.directionalLight.position.set (lightDir.x, lightDir.y, lightDir.z);

        const viewDirection = new THREE.Vector3 (lightDir.x, lightDir.y, lightDir.z).normalize ();
        const upDirection = new THREE.Vector3 (camera.up.x, camera.up.y, camera.up.z).normalize ();
        const sideDirection = new THREE.Vector3 ().crossVectors (viewDirection, upDirection).normalize ();
        const fillDirection = viewDirection.multiplyScalar (0.45).add (sideDirection.multiplyScalar (0.8)).add (upDirection.multiplyScalar (0.35));
        this.fillLight.position.copy (fillDirection);

        const lowerFillDirection = new THREE.Vector3 (lightDir.x, lightDir.y, lightDir.z).normalize ()
            .multiplyScalar (0.35)
            .add (new THREE.Vector3 (camera.up.x, camera.up.y, camera.up.z).normalize ().multiplyScalar (-0.9));
        this.lowerFillLight.position.copy (lowerFillDirection);

        const sideFillDirection = new THREE.Vector3 ().crossVectors (
            new THREE.Vector3 (lightDir.x, lightDir.y, lightDir.z).normalize (),
            new THREE.Vector3 (camera.up.x, camera.up.y, camera.up.z).normalize ()
        ).normalize ().multiplyScalar (-1.0);
        this.sideFillLight.position.copy (sideFillDirection);
    }
}
