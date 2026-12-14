import { SidebarDetailsPanel } from './sidebardetailspanel.js';
import { SidebarSettingsPanel } from './sidebarsettingspanel.js';

// The properties and the settings of the viewer, each shown in its own floating panel.
export class Sidebar
{
    constructor (detailsDiv, settingsDiv, settings)
    {
        this.callbacks = null;
        this.detailsPanel = new SidebarDetailsPanel (detailsDiv);
        this.settingsPanel = new SidebarSettingsPanel (settingsDiv, settings);
        this.detailsPanel.Show (true);
        this.settingsPanel.Show (true);
    }

    Init (callbacks)
    {
        this.callbacks = callbacks;
        this.settingsPanel.Init ({
            getShadingType : () => {
                return this.callbacks.getShadingType ();
            },
            getProjectionMode : () => {
                return this.callbacks.getProjectionMode ();
            },
            getDefaultMaterials : () => {
                return this.callbacks.getDefaultMaterials ();
            },
            onEnvironmentMapChanged : () => {
                this.callbacks.onEnvironmentMapChanged ();
            },
            onBackgroundColorChanged : () => {
                this.callbacks.onBackgroundColorChanged ();
            },
            onDefaultColorChanged : () => {
                this.callbacks.onDefaultColorChanged ();
            },
            onEdgeDisplayChanged : () => {
                this.callbacks.onEdgeDisplayChanged ();
            }
        });
    }

    UpdateControlsStatus ()
    {
        this.settingsPanel.UpdateControlsStatus ();
    }

    UpdateControlsVisibility ()
    {
        this.settingsPanel.UpdateControlsVisibility ();
    }

    ResizeDetails ()
    {
        this.detailsPanel.Resize ();
    }

    ResizeSettings ()
    {
        this.settingsPanel.Resize ();
    }

    Clear ()
    {
        this.detailsPanel.Clear ();
        this.settingsPanel.Clear ();
    }

    AddObject3DProperties (model, object3D, materials)
    {
        this.detailsPanel.AddObject3DProperties (model, object3D, materials);
    }

    AddMaterialProperties (material)
    {
        this.detailsPanel.AddMaterialProperties (material);
    }
}
