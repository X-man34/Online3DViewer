import * as assert from 'assert';
import * as THREE from 'three';
import { ConvertGltfColors } from '../../source/engine/threejs/gltfloader.js';
import { RGBColor } from '../../source/engine/model/color.js';

export default function suite ()
{

function ConvertMaterial (generator, material, isDefaultMaterial, geometry)
{
    let scene = new THREE.Scene ();
    scene.add (new THREE.Mesh (geometry || new THREE.BufferGeometry (), material));
    scene.add (new THREE.Mesh (geometry || new THREE.BufferGeometry (), material));
    ConvertGltfColors ({
        asset : { generator : generator },
        scene : scene,
        parser : { associations : new Map (isDefaultMaterial ? [] : [[material, { materials : 0 }]]) }
    }, new RGBColor (200, 100, 0));
    return material;
}

function GetColor (material)
{
    return material.color.toArray ().map ((component) => Math.round (component * 255));
}

describe ('Gltf Native Loader Colors', function () {
    beforeEach (function () {
        this.colorManagement = THREE.ColorManagement.enabled;
        THREE.ColorManagement.enabled = false;
    });

    afterEach (function () {
        THREE.ColorManagement.enabled = this.colorManagement;
    });

    it ('Linear Colors Are Converted Once', function () {
        let material = new THREE.MeshStandardMaterial ({ color : new THREE.Color (0.5, 0.0, 1.0) });
        assert.deepStrictEqual (GetColor (ConvertMaterial ('Khronos glTF Blender I/O', material, false)), [188, 0, 255]);
    });

    it ('SolidWorks Colors Are Kept', function () {
        let material = new THREE.MeshStandardMaterial ({ color : new THREE.Color (0.6, 0.4, 0.2) });
        assert.deepStrictEqual (GetColor (ConvertMaterial ('SOLIDWORKSGLTF', material, false)), [153, 102, 51]);
    });

    it ('Textures Are Used Without Conversion', function () {
        let texture = new THREE.Texture ();
        texture.colorSpace = THREE.SRGBColorSpace;
        ConvertMaterial ('SOLIDWORKSGLTF', new THREE.MeshStandardMaterial ({ map : texture }), false);
        assert.strictEqual (texture.colorSpace, THREE.NoColorSpace);
    });

    it ('Missing Materials Get The Default Color', function () {
        let material = ConvertMaterial (undefined, new THREE.MeshStandardMaterial ({ metalness : 1.0 }), true);
        assert.deepStrictEqual (GetColor (material), [200, 100, 0]);
        assert.strictEqual (material.metalness, 0.0);
    });

    it ('Vertex Colors', function () {
        let geometry = new THREE.BufferGeometry ();
        geometry.setAttribute ('color', new THREE.BufferAttribute (new Uint8Array ([128, 0, 255, 77]), 4, true));
        ConvertMaterial ('Other', new THREE.MeshStandardMaterial ({ vertexColors : true }), false, geometry);
        assert.deepStrictEqual ([...geometry.attributes.color.array], [188, 0, 255, 77]);
    });
});

}
