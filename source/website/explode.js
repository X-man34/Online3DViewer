import * as THREE from 'three';

// For each part, the offset that moves it away from the centre of the model at full explode.
// The centre is the middle of the box around all the part centres.
export function CalculateExplodeDirections (centers)
{
    let directions = [];
    if (centers.length < 2) {
        return directions;
    }
    let box = new THREE.Box3 ();
    for (let item of centers) {
        box.expandByPoint (item.center);
    }
    let modelCenter = box.getCenter (new THREE.Vector3 ());
    for (let item of centers) {
        directions.push ({
            meshInstanceId : item.meshInstanceId,
            direction : item.center.clone ().sub (modelCenter)
        });
    }
    return directions;
}

// Moves parts away from the centre of the model. Explode offsets are added to the part's
// own translation, so parts moved by hand keep their offset.
export class ExplodeController
{
    constructor (viewer)
    {
        this.viewer = viewer;
        this.factor = 0.0;
        this.directions = null;
    }

    GetFactor ()
    {
        return this.factor;
    }

    IsExploded ()
    {
        return this.factor > 0.0;
    }

    SetFactor (factor)
    {
        if (this.directions === null) {
            this.directions = CalculateExplodeDirections (this.viewer.GetComponentCenters ());
        }
        let delta = factor - this.factor;
        this.factor = factor;
        if (delta === 0.0 || this.directions.length === 0) {
            return;
        }
        let items = [];
        for (let item of this.directions) {
            let translation = this.viewer.GetComponentTranslation (item.meshInstanceId);
            translation.add (item.direction.clone ().multiplyScalar (delta));
            items.push ({
                meshInstanceId : item.meshInstanceId,
                translation : translation
            });
        }
        this.viewer.SetComponentTranslations (items);
    }

    // Forgets the explode state, for example after parts were reset or a new model was loaded.
    Clear ()
    {
        this.factor = 0.0;
        this.directions = null;
    }
}
