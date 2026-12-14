import { ColorComponentToFloat } from '../model/color.js';

import * as THREE from 'three';

// Objects on this layer write depth for the outline, so a part in front hides the outline behind it.
export const OutlineDepthLayer = 30;
// Objects on this layer get an outline.
export const OutlineMaskLayer = 31;

const OutlineVertexShader = `
varying vec2 vUv;
void main () {
    vUv = uv;
    gl_Position = vec4 (position.xy, 0.0, 1.0);
}
`;

const OutlineFragmentShader = `
uniform sampler2D maskTexture;
uniform vec2 texelSize;
uniform vec3 outlineColor;
uniform float thickness;
varying vec2 vUv;
void main () {
    float center = texture2D (maskTexture, vUv).r;
    if (center > 0.5) {
        discard;
    }
    float outside = 0.0;
    for (int i = 0; i < 16; i++) {
        float angle = float (i) * 0.392699;
        vec2 direction = vec2 (cos (angle), sin (angle)) * texelSize;
        outside = max (outside, texture2D (maskTexture, vUv + direction * thickness).r);
        outside = max (outside, texture2D (maskTexture, vUv + direction * thickness * 0.5).r);
    }
    if (outside < 0.5) {
        discard;
    }
    gl_FragColor = vec4 (outlineColor, 1.0);
}
`;

// Draws an outline around the visible part of the selected meshes, on top of the normal render.
// The normal render is left untouched: the outline is found in a separate mask image.
export class OutlineRenderer
{
    constructor ()
    {
        this.maskTarget = null;
        this.drawingBufferSize = new THREE.Vector2 ();
        this.depthMaterial = new THREE.MeshBasicMaterial ({
            colorWrite : false,
            side : THREE.DoubleSide
        });
        this.maskMaterial = new THREE.MeshBasicMaterial ({
            color : 0xffffff,
            side : THREE.DoubleSide
        });
        this.quadMaterial = new THREE.ShaderMaterial ({
            uniforms : {
                maskTexture : { value : null },
                texelSize : { value : new THREE.Vector2 (1.0, 1.0) },
                outlineColor : { value : new THREE.Color (0.2, 0.58, 0.74) },
                thickness : { value : 2.0 }
            },
            vertexShader : OutlineVertexShader,
            fragmentShader : OutlineFragmentShader,
            depthTest : false,
            depthWrite : false,
            transparent : true
        });
        this.quadScene = new THREE.Scene ();
        this.quadCamera = new THREE.OrthographicCamera (-1.0, 1.0, 1.0, -1.0, 0.0, 1.0);
        this.quadMesh = new THREE.Mesh (new THREE.PlaneGeometry (2.0, 2.0), this.quadMaterial);
        this.quadMesh.frustumCulled = false;
        this.quadScene.add (this.quadMesh);
        this.clearColor = new THREE.Color ();
    }

    SetColor (color)
    {
        this.quadMaterial.uniforms.outlineColor.value.setRGB (
            ColorComponentToFloat (color.r),
            ColorComponentToFloat (color.g),
            ColorComponentToFloat (color.b)
        );
    }

    Render (renderer, scene, camera, clippingPlanes)
    {
        renderer.getDrawingBufferSize (this.drawingBufferSize);
        let width = Math.max (1, Math.floor (this.drawingBufferSize.x));
        let height = Math.max (1, Math.floor (this.drawingBufferSize.y));
        if (this.maskTarget === null) {
            this.maskTarget = new THREE.WebGLRenderTarget (width, height, {
                depthBuffer : true,
                stencilBuffer : false
            });
        } else if (this.maskTarget.width !== width || this.maskTarget.height !== height) {
            this.maskTarget.setSize (width, height);
        }

        let planes = clippingPlanes.length > 0 ? clippingPlanes : null;
        this.depthMaterial.clippingPlanes = planes;
        this.maskMaterial.clippingPlanes = planes;

        let oldTarget = renderer.getRenderTarget ();
        let oldAutoClear = renderer.autoClear;
        let oldClearAlpha = renderer.getClearAlpha ();
        renderer.getClearColor (this.clearColor);
        let oldOverrideMaterial = scene.overrideMaterial;
        let oldBackground = scene.background;
        let oldLayersMask = camera.layers.mask;

        renderer.autoClear = false;
        scene.background = null;
        renderer.setRenderTarget (this.maskTarget);
        renderer.setClearColor (0x000000, 1.0);
        renderer.clear (true, true, false);

        scene.overrideMaterial = this.depthMaterial;
        camera.layers.set (OutlineDepthLayer);
        renderer.render (scene, camera);

        scene.overrideMaterial = this.maskMaterial;
        camera.layers.set (OutlineMaskLayer);
        renderer.render (scene, camera);

        camera.layers.mask = oldLayersMask;
        scene.overrideMaterial = oldOverrideMaterial;
        scene.background = oldBackground;
        renderer.setClearColor (this.clearColor, oldClearAlpha);
        renderer.setRenderTarget (oldTarget);

        let pixelRatio = renderer.getPixelRatio ();
        this.quadMaterial.uniforms.maskTexture.value = this.maskTarget.texture;
        this.quadMaterial.uniforms.texelSize.value.set (1.0 / width, 1.0 / height);
        this.quadMaterial.uniforms.thickness.value = 3.0 * pixelRatio;
        renderer.render (this.quadScene, this.quadCamera);
        renderer.autoClear = oldAutoClear;
    }

    Dispose ()
    {
        if (this.maskTarget !== null) {
            this.maskTarget.dispose ();
            this.maskTarget = null;
        }
        this.depthMaterial.dispose ();
        this.maskMaterial.dispose ();
        this.quadMaterial.dispose ();
        this.quadMesh.geometry.dispose ();
    }
}
