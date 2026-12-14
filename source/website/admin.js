import { AddDiv, AddDomElement, ClearDomElement, ShowDomElement } from '../engine/viewer/domutils.js';
import { GetFileExtension } from '../engine/io/fileutils.js';
import { Loc, FLoc } from '../engine/core/localization.js';
import { CallApi, GetModelLink, GetModelPageUrl, UploadFile } from './apiclient.js';
import { ButtonDialog } from './dialog.js';
import { ModelFileExtensions } from './modelfileformats.js';
import { ShowModelShareDialog } from './modelsharedialog.js';
import { Settings, Theme } from './settings.js';
import { ShowSignInDialog } from './signindialog.js';
import { ThemeHandler } from './themehandler.js';
import { AddCopyButton, AddSelect, AddTextDiv } from './utils.js';

const pencilIcon = '<path d="M4 20l1-5L16 4l4 4L9 19z"/><path d="M13 7l4 4"/>';
const trashIcon = '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v5M14 11v5"/>';

const visibilityValues = ['private', 'public'];

function GetSizeText (size)
{
    let megabytes = size / (1024 * 1024);
    return megabytes < 0.1 ? Math.ceil (size / 1024) + ' KB' : megabytes.toFixed (1) + ' MB';
}

function GetAccessText (model)
{
    if (model.status !== 'ready') {
        return Loc ('Upload not finished');
    }
    if (model.visibility === 'public') {
        return Loc ('Public');
    }
    if (model.linkAccess === 'anyone') {
        return Loc ('Anyone with the link');
    }
    if (model.allowedEmails.length === 0) {
        return Loc ('Private');
    }
    if (model.allowedEmails.length === 1) {
        return Loc ('Shared with 1 person');
    }
    return FLoc ('Shared with {0} people', model.allowedEmails.length);
}

class UploadProgress
{
    constructor (parentDiv)
    {
        this.progress = AddDomElement (parentDiv, 'progress', 'admin_progress');
        this.progress.max = 1;
        this.textDiv = AddDiv (parentDiv, 'admin_hint');
        this.Show (null);
    }

    // The ratio is null when there is no upload.
    Show (ratio)
    {
        ShowDomElement (this.progress, ratio !== null);
        ShowDomElement (this.textDiv, ratio !== null);
        if (ratio !== null) {
            this.progress.value = ratio;
            // The browser reports data as sent before it really leaves the computer.
            this.textDiv.textContent = ratio < 1 ? Loc ('Uploading...') : Loc ('Finishing upload, keep this tab open...');
        }
    }
}

export class Admin
{
    constructor (parameters)
    {
        this.contentDiv = parameters.contentDiv;
        this.models = [];
        this.listDiv = null;
        this.messageDiv = null;
        this.isUploading = false;
        this.replacement = null;
        this.draggedModel = null;
        this.closedSections = new Set ();
    }

    async Load ()
    {
        let settings = new Settings (Theme.Light);
        settings.LoadFromCookies ();
        new ThemeHandler ().SwitchTheme (settings.themeId);

        window.addEventListener ('beforeunload', (ev) => {
            if (this.isUploading) {
                ev.preventDefault ();
            }
        });
        await this.Refresh ();
    }

    async Refresh ()
    {
        ClearDomElement (this.contentDiv);
        try {
            let account = await CallApi ('GET', 'me');
            if (account.user === null || !account.user.isAdmin) {
                this.ShowSignIn (account);
                return;
            }
            this.models = (await CallApi ('GET', 'admin/models')).models;
        } catch (error) {
            AddTextDiv (this.contentDiv, 'ov_account_error', error.message);
            return;
        }
        this.AddUploadForm ();
        this.messageDiv = AddDiv (this.contentDiv, 'ov_account_error');
        this.messageDiv.setAttribute ('role', 'alert');
        this.listDiv = AddDiv (this.contentDiv);
        this.FillList ();
    }

    ShowSignIn (account)
    {
        let message = Loc ('Sign in with the Google account of the site owner to manage models.');
        if (account.user !== null) {
            message = FLoc ('{0} can\'t manage models. Sign in with the Google account of the site owner.', account.user.email);
        }
        AddTextDiv (this.contentDiv, 'admin_section', message);
        this.AddButton (this.contentDiv, Loc ('Sign in'), '', () => {
            ShowSignInDialog (account, null, () => {
                this.Refresh ();
            });
        });
    }

    AddButton (parentDiv, text, className, onClick)
    {
        let button = AddDomElement (parentDiv, 'button', 'ov_account_button ' + className, text);
        button.setAttribute ('type', 'button');
        button.addEventListener ('click', onClick);
        return button;
    }

    AddIconButton (parentDiv, icon, text, model, onClick)
    {
        let button = this.AddButton (parentDiv, '<svg viewBox="0 0 24 24" aria-hidden="true">' + icon + '</svg>', 'admin_icon_button', onClick);
        button.setAttribute ('title', text);
        button.setAttribute ('aria-label', text + ' ' + model.displayName);
        return button;
    }

    AddUploadForm ()
    {
        let form = AddDomElement (this.contentDiv, 'form', 'admin_section admin_upload');
        AddDiv (form, 'admin_title', Loc ('Upload a model'));

        let fileInput = AddDomElement (form, 'input');
        fileInput.setAttribute ('type', 'file');
        fileInput.setAttribute ('aria-label', Loc ('Model file'));
        fileInput.setAttribute ('accept', ModelFileExtensions.map ((extension) => '.' + extension).join (','));
        fileInput.required = true;

        let rowDiv = AddDiv (form, 'admin_upload_row');
        let nameInput = AddDomElement (rowDiv, 'input', 'ov_account_input');
        nameInput.setAttribute ('type', 'text');
        nameInput.setAttribute ('placeholder', Loc ('Name'));
        nameInput.setAttribute ('aria-label', Loc ('Name'));
        nameInput.setAttribute ('maxlength', '100');
        nameInput.required = true;
        let visibilitySelect = AddSelect (rowDiv, [Loc ('Private'), Loc ('Public')], 0, null);
        visibilitySelect.setAttribute ('aria-label', Loc ('Visibility'));
        let button = AddDomElement (rowDiv, 'button', 'ov_account_button', Loc ('Upload'));
        button.setAttribute ('type', 'submit');

        let progress = new UploadProgress (form);

        fileInput.addEventListener ('change', () => {
            if (fileInput.files.length > 0 && nameInput.value.length === 0) {
                nameInput.value = fileInput.files[0].name.replace (/\.[^.]*$/, '').substring (0, 100);
            }
        });

        form.addEventListener ('submit', async (ev) => {
            ev.preventDefault ();
            button.disabled = true;
            let isUploaded = await this.RunUpload (async () => {
                progress.Show (0);
                await this.Upload (fileInput.files[0], nameInput.value, visibilityValues[visibilitySelect.selectedIndex], (ratio) => {
                    progress.Show (ratio);
                });
            });
            progress.Show (null);
            button.disabled = false;
            if (isUploaded) {
                form.reset ();
            }
        });
    }

    async Upload (file, displayName, visibility, onProgress)
    {
        this.CheckFile (file);
        let { model, uploadUrl } = await CallApi ('POST', 'admin/models', {
            displayName : displayName,
            fileName : file.name,
            visibility : visibility
        });
        try {
            await UploadFile (uploadUrl, file, onProgress);
        } catch (error) {
            // Don't leave an empty entry behind. If this fails too, it can be deleted from the list.
            await CallApi ('DELETE', 'admin/models/' + model.id).catch (() => {});
            throw error;
        }
        let completed = await CallApi ('POST', 'admin/models/' + model.id + '/complete');
        this.models.push (completed.model);
        this.FillList ();
    }

    CheckFile (file)
    {
        if (!ModelFileExtensions.includes (GetFileExtension (file.name))) {
            throw new Error (Loc ('This file type is not supported.'));
        }
    }

    async ReplaceFile (model, file)
    {
        await this.RunUpload (async () => {
            this.CheckFile (file);
            this.replacement = { modelId : model.id, ratio : 0, progress : null };
            this.FillList ();
            let { uploadUrl } = await CallApi ('POST', 'admin/models/' + model.id + '/replace', { fileName : file.name });
            await UploadFile (uploadUrl, file, (ratio) => {
                this.replacement.ratio = ratio;
                this.replacement.progress.Show (ratio);
            });
            let completed = await CallApi ('POST', 'admin/models/' + model.id + '/complete');
            this.models = this.models.map ((current) => current.id === model.id ? completed.model : current);
        });
        if (this.replacement !== null && this.replacement.modelId === model.id) {
            this.replacement = null;
            this.FillList ();
        }
    }

    async RunUpload (action)
    {
        if (this.isUploading) {
            this.messageDiv.textContent = Loc ('Wait until the current upload is finished.');
            return false;
        }
        this.isUploading = true;
        let isUploaded = await this.RunAction (action);
        this.isUploading = false;
        return isUploaded;
    }

    async RunAction (action)
    {
        this.messageDiv.textContent = '';
        try {
            await action ();
            return true;
        } catch (error) {
            this.messageDiv.textContent = error.message;
            return false;
        }
    }

    ReplaceModel (newModel)
    {
        this.models = this.models.map ((model) => model.id === newModel.id ? newModel : model);
        this.FillList ();
    }

    FillList ()
    {
        ClearDomElement (this.listDiv);
        this.AddSection ('public', Loc ('Public'), Loc ('Everyone can see these on the home page.'));
        this.AddSection ('private', Loc ('Private'), Loc ('Only you and the people you share with can open these.'));
    }

    AddSection (visibility, title, description)
    {
        let models = this.models.filter ((model) => model.visibility === visibility);
        let section = AddDomElement (this.listDiv, 'details', 'admin_models');
        section.open = !this.closedSections.has (visibility);
        section.addEventListener ('toggle', () => {
            if (section.open) {
                this.closedSections.delete (visibility);
            } else {
                this.closedSections.add (visibility);
            }
        });
        AddDomElement (section, 'summary', 'admin_models_title', title + ' (' + models.length + ')');
        AddDiv (section, 'admin_hint', description);
        if (models.length === 0) {
            AddDiv (section, 'admin_models_empty', Loc ('No models here. Drag one here to move it.'));
        }
        for (let model of models) {
            this.AddModel (section, model);
        }

        let canDrop = () => this.draggedModel !== null && this.draggedModel.visibility !== visibility;
        section.addEventListener ('dragover', (ev) => {
            if (canDrop ()) {
                ev.preventDefault ();
                ev.dataTransfer.dropEffect = 'move';
                section.classList.add ('drop_target');
            }
        });
        section.addEventListener ('dragleave', (ev) => {
            if (!section.contains (ev.relatedTarget)) {
                section.classList.remove ('drop_target');
            }
        });
        section.addEventListener ('drop', (ev) => {
            section.classList.remove ('drop_target');
            if (canDrop ()) {
                ev.preventDefault ();
                this.MoveModel (this.draggedModel, visibility);
            }
        });
    }

    async MoveModel (model, visibility)
    {
        let isMoved = await this.RunAction (async () => {
            let result = await CallApi ('PATCH', 'admin/models/' + model.id, { visibility : visibility });
            this.closedSections.delete (visibility);
            this.ReplaceModel (result.model);
        });
        if (!isMoved) {
            // Show the saved state again.
            this.FillList ();
            return;
        }
        let rowDiv = this.listDiv.querySelector ('[data-model-id="' + model.id + '"]');
        if (rowDiv !== null) {
            rowDiv.classList.add ('moved');
            rowDiv.scrollIntoView ({ block : 'nearest' });
        }
    }

    AddModel (parentDiv, model)
    {
        let isReady = model.status === 'ready';
        let rowDiv = AddDiv (parentDiv, 'admin_model');
        rowDiv.dataset.modelId = model.id;
        if (isReady) {
            rowDiv.draggable = true;
            rowDiv.addEventListener ('dragstart', (ev) => {
                this.draggedModel = model;
                ev.dataTransfer.effectAllowed = 'move';
                ev.dataTransfer.setData ('text/plain', model.displayName);
            });
            rowDiv.addEventListener ('dragend', () => {
                this.draggedModel = null;
            });
        }
        let infoDiv = AddDiv (rowDiv, 'admin_model_info');
        let titleDiv = AddDiv (infoDiv, 'admin_model_title');
        if (isReady) {
            let link = AddDomElement (titleDiv, 'a', 'admin_model_name');
            link.textContent = model.displayName;
            link.href = GetModelPageUrl (model);
            link.draggable = false;
            this.AddIconButton (titleDiv, pencilIcon, Loc ('Rename'), model, () => {
                this.ShowRenameDialog (model);
            });
        } else {
            AddTextDiv (titleDiv, 'admin_model_name', model.displayName);
        }
        let details = isReady ? [GetAccessText (model), model.fileName, GetSizeText (model.size)] : [GetAccessText (model), model.fileName];
        AddTextDiv (infoDiv, 'admin_hint', details.join (' · '));

        if (this.replacement !== null && this.replacement.modelId === model.id) {
            this.replacement.progress = new UploadProgress (infoDiv);
            this.replacement.progress.Show (this.replacement.ratio);
        }

        let buttonsDiv = AddDiv (rowDiv, 'admin_model_buttons');
        if (isReady) {
            let shareButton = AddCopyButton (buttonsDiv, 'admin_share_button', Loc ('Share'), () => GetModelLink (model));
            shareButton.setAttribute ('title', Loc ('Copy link'));
            this.AddVisibilitySelect (buttonsDiv, model);
            let accessButton = this.AddButton (buttonsDiv, Loc ('Access'), 'outline', () => {
                ShowModelShareDialog (model, (newModel) => {
                    this.ReplaceModel (newModel);
                });
            });
            if (model.visibility === 'public') {
                // Keeps its place, so the buttons of all models are aligned.
                accessButton.style.visibility = 'hidden';
            }
            let replaceButton = this.AddButton (buttonsDiv, Loc ('Replace'), 'outline', () => {
                this.SelectReplacementFile (model);
            });
            replaceButton.setAttribute ('title', Loc ('Upload a new file, and keep the links'));
        }
        this.AddIconButton (buttonsDiv, trashIcon, Loc ('Delete'), model, () => {
            this.ShowDeleteDialog (model);
        });
    }

    SelectReplacementFile (model)
    {
        let fileInput = document.createElement ('input');
        fileInput.type = 'file';
        fileInput.accept = ModelFileExtensions.map ((extension) => '.' + extension).join (',');
        fileInput.addEventListener ('change', () => {
            let file = fileInput.files[0];
            let { dialog, contentDiv } = this.ShowActionDialog (Loc ('Replace file'), Loc ('Replace'), () => {
                return this.ReplaceFile (model, file);
            });
            AddTextDiv (contentDiv, null, FLoc ('The file of "{0}" will be replaced with {1}. The name, links and sharing stay the same. The current file is deleted when the upload is finished.', model.displayName, file.name));
            dialog.Open ();
        });
        fileInput.click ();
    }

    AddVisibilitySelect (parentDiv, model)
    {
        let select = AddSelect (parentDiv, [Loc ('Private'), Loc ('Public')], visibilityValues.indexOf (model.visibility), (index) => {
            select.disabled = true;
            this.MoveModel (model, visibilityValues[index]);
        });
        select.setAttribute ('aria-label', FLoc ('Visibility of {0}', model.displayName));
    }

    ShowActionDialog (title, buttonText, onOk)
    {
        let dialog = new ButtonDialog ();
        let contentDiv = dialog.Init (title, [
            {
                name : Loc ('Cancel'),
                subClass : 'outline',
                onClick () {
                    dialog.Close ();
                }
            },
            {
                name : buttonText,
                onClick : () => {
                    dialog.Close ();
                    onOk ();
                }
            }
        ]);
        return { dialog, contentDiv };
    }

    ShowRenameDialog (model)
    {
        let { dialog, contentDiv } = this.ShowActionDialog (Loc ('Rename'), Loc ('Save'), () => {
            this.RunAction (async () => {
                let result = await CallApi ('PATCH', 'admin/models/' + model.id, { displayName : nameInput.value });
                this.ReplaceModel (result.model);
            });
        });
        let nameInput = AddDomElement (contentDiv, 'input', 'ov_dialog_text ov_account_input');
        nameInput.setAttribute ('type', 'text');
        nameInput.setAttribute ('aria-label', Loc ('Name'));
        nameInput.setAttribute ('maxlength', '100');
        nameInput.value = model.displayName;
        AddDiv (contentDiv, 'ov_dialog_section', Loc ('Existing links keep working.'));
        dialog.Open ();
        nameInput.focus ();
    }

    ShowDeleteDialog (model)
    {
        let { dialog, contentDiv } = this.ShowActionDialog (Loc ('Delete model'), Loc ('Delete'), () => {
            this.RunAction (async () => {
                await CallApi ('DELETE', 'admin/models/' + model.id);
                this.models = this.models.filter ((current) => current.id !== model.id);
                this.FillList ();
            });
        });
        AddTextDiv (contentDiv, null, FLoc ('"{0}" and its file will be deleted permanently, and its links will stop working.', model.displayName));
        dialog.Open ();
    }
}
