import * as assert from 'assert';
import { Coord3D, CoordIsEqual3D } from '../../source/engine/geometry/coord3d.js';
import { Direction } from '../../source/engine/geometry/geometry.js';
import { GetStandardViewDirections, StandardView } from '../../source/engine/viewer/viewer.js';
import { ViewHistory } from '../../source/website/viewhistory.js';
import { CalculateExplodeDirections } from '../../source/website/explode.js';
import * as THREE from 'three';
import { GetFileListKey, GetVersionedUrlKey, OpenedModelCache } from '../../source/website/modelcache.js';
import { ImporterFileList, InputFile } from '../../source/engine/import/importerfiles.js';
import { FileSource } from '../../source/engine/io/fileutils.js';

export default function suite ()
{

describe ('Standard Views', function () {
    it ('Y up', function () {
        let front = GetStandardViewDirections (StandardView.Front, Direction.Y);
        assert.ok (CoordIsEqual3D (front.eyeDirection, new Coord3D (0.0, 0.0, 1.0)));
        assert.ok (CoordIsEqual3D (front.up, new Coord3D (0.0, 1.0, 0.0)));

        let top = GetStandardViewDirections (StandardView.Top, Direction.Y);
        assert.ok (CoordIsEqual3D (top.eyeDirection, new Coord3D (0.0, 1.0, 0.0)));
        assert.ok (CoordIsEqual3D (top.up, new Coord3D (0.0, 0.0, -1.0)));

        let left = GetStandardViewDirections (StandardView.Left, Direction.Y);
        assert.ok (CoordIsEqual3D (left.eyeDirection, new Coord3D (-1.0, 0.0, 0.0)));
    });

    it ('Z up', function () {
        let front = GetStandardViewDirections (StandardView.Front, Direction.Z);
        assert.ok (CoordIsEqual3D (front.eyeDirection, new Coord3D (0.0, -1.0, 0.0)));
        assert.ok (CoordIsEqual3D (front.up, new Coord3D (0.0, 0.0, 1.0)));

        let bottom = GetStandardViewDirections (StandardView.Bottom, Direction.Z);
        assert.ok (CoordIsEqual3D (bottom.eyeDirection, new Coord3D (0.0, 0.0, -1.0)));
        assert.ok (CoordIsEqual3D (bottom.up, new Coord3D (0.0, -1.0, 0.0)));
    });

    it ('Isometric', function () {
        let iso = GetStandardViewDirections (StandardView.Isometric, Direction.Y);
        let length = 1.0 / Math.sqrt (3.0);
        assert.ok (CoordIsEqual3D (iso.eyeDirection, new Coord3D (length, length, length)));
    });
});

describe ('View History', function () {
    it ('Undo and redo', function () {
        let history = new ViewHistory ();
        assert.ok (!history.CanUndo ());
        assert.strictEqual (history.Undo ('a'), null);

        history.Push ('a');
        history.Push ('b');
        assert.strictEqual (history.Undo ('c'), 'b');
        assert.strictEqual (history.Undo ('b'), 'a');
        assert.ok (!history.CanUndo ());
        assert.strictEqual (history.Redo ('a'), 'b');
        assert.strictEqual (history.Redo ('b'), 'c');
        assert.ok (!history.CanRedo ());
    });

    it ('A new change clears redo', function () {
        let history = new ViewHistory ();
        history.Push ('a');
        history.Undo ('b');
        assert.ok (history.CanRedo ());
        history.Push ('a');
        assert.ok (!history.CanRedo ());
    });

    it ('Size limit', function () {
        let history = new ViewHistory (2);
        history.Push ('a');
        history.Push ('b');
        history.Push ('c');
        assert.strictEqual (history.Undo ('d'), 'c');
        assert.strictEqual (history.Undo ('c'), 'b');
        assert.ok (!history.CanUndo ());
    });
});


describe ('Explode', function () {
    it ('Moves parts away from the centre', function () {
        let centers = [
            { meshInstanceId : 'a', center : new THREE.Vector3 (0.0, 0.0, 0.0) },
            { meshInstanceId : 'b', center : new THREE.Vector3 (4.0, 0.0, 0.0) },
            { meshInstanceId : 'c', center : new THREE.Vector3 (2.0, 2.0, 0.0) }
        ];
        let directions = CalculateExplodeDirections (centers);
        assert.strictEqual (directions.length, 3);
        assert.ok (directions[0].direction.equals (new THREE.Vector3 (-2.0, -1.0, 0.0)));
        assert.ok (directions[1].direction.equals (new THREE.Vector3 (2.0, -1.0, 0.0)));
        assert.ok (directions[2].direction.equals (new THREE.Vector3 (0.0, 1.0, 0.0)));
    });

    it ('Does nothing with one part', function () {
        let centers = [
            { meshInstanceId : 'a', center : new THREE.Vector3 (1.0, 2.0, 3.0) }
        ];
        assert.strictEqual (CalculateExplodeDirections (centers).length, 0);
    });
});


describe ('Model Cache', function () {
    it ('Versioned url key', function () {
        let signed = 'https://bucket.r2.dev/models/abc/part.step?X-Amz-Expires=600&X-Amz-Signature=123';
        let signedAgain = 'https://bucket.r2.dev/models/abc/part.step?X-Amz-Expires=600&X-Amz-Signature=456';
        assert.strictEqual (GetVersionedUrlKey (signed), 'https://bucket.r2.dev/models/abc/part.step');
        assert.strictEqual (GetVersionedUrlKey (signed), GetVersionedUrlKey (signedAgain));
        assert.strictEqual (GetVersionedUrlKey ('https://example.com/part.step'), null);
    });

    it ('File list key', function () {
        let a = new InputFile ('a.obj', FileSource.Url, 'https://example.com/a.obj');
        let b = new InputFile ('a.mtl', FileSource.Url, 'https://example.com/a.mtl');
        assert.strictEqual (GetFileListKey ([a, b]), GetFileListKey ([b, a]));
        assert.notStrictEqual (GetFileListKey ([a]), GetFileListKey ([a, b]));
        assert.strictEqual (GetFileListKey ([]), null);
        let file = { name : 'a.stl', size : 10, lastModified : 5 };
        let local = new InputFile ('a.stl', FileSource.File, file);
        assert.strictEqual (GetFileListKey ([local]), 'file:a.stl:10:5');
    });

    it ('Keeps the most recent models', function () {
        let cache = new OpenedModelCache ();
        for (let i = 0; i < 6; i++) {
            cache.Put ('model' + i, new ImporterFileList (), { model : i });
        }
        assert.strictEqual (cache.Get ('model0'), null);
        assert.strictEqual (cache.Get ('model1'), null);
        assert.strictEqual (cache.Get ('model2').importResult.model, 2);
        cache.Put ('model6', new ImporterFileList (), { model : 6 });
        assert.notStrictEqual (cache.Get ('model2'), null);
        assert.strictEqual (cache.Get ('model3'), null);
    });
});

}
