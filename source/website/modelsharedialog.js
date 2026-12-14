import { AddDiv, AddDomElement, ClearDomElement } from '../engine/viewer/domutils.js';
import { Loc, FLoc } from '../engine/core/localization.js';
import { CallApi, GetModelLink } from './apiclient.js';
import { ButtonDialog } from './dialog.js';
import { AddCopyableTextInput, AddSelect, AddTextDiv } from './utils.js';

const visibilityValues = ['private', 'public'];
const linkAccessValues = ['restricted', 'anyone'];

function CreateShareDialog (model)
{
    let dialog = new ButtonDialog ();
    let contentDiv = dialog.Init (Loc ('Share'), [
        {
            name : Loc ('Close'),
            onClick () {
                dialog.Close ();
            }
        }
    ]);
    AddTextDiv (contentDiv, 'ov_dialog_inner_title', model.displayName);
    return { dialog, contentDiv };
}

// For viewers, who can only pass on the link.
export function ShowModelLinkDialog (model)
{
    let { dialog, contentDiv } = CreateShareDialog (model);
    if (model.visibility !== 'public') {
        AddDiv (contentDiv, 'ov_dialog_section', Loc ('This model is private. The link works only for people the owner gave access to.'));
    }
    let url = GetModelLink (model);
    AddCopyableTextInput (contentDiv, () => url).value = url;
    dialog.Open ();
    return dialog;
}

// For the owner, who can change the access. The model must come from an admin api call.
export function ShowModelShareDialog (originalModel, onChanged)
{
    let model = originalModel;
    let { dialog, contentDiv } = CreateShareDialog (model);
    let settingsDiv = AddDiv (contentDiv);
    let errorDiv = AddDiv (contentDiv, 'ov_account_error');
    errorDiv.setAttribute ('role', 'alert');

    async function Change (method, subPath, body)
    {
        errorDiv.textContent = '';
        let isChanged = false;
        try {
            let result = await CallApi (method, 'admin/models/' + model.id + subPath, body);
            model = result.model;
            isChanged = true;
        } catch (error) {
            errorDiv.textContent = error.message;
        }
        // In case of an error this restores the controls to the saved state.
        Fill ();
        if (isChanged) {
            onChanged (model);
        }
        return isChanged;
    }

    function AddPeople (parentDiv)
    {
        let section = AddDiv (parentDiv, 'ov_dialog_section');
        AddDiv (section, 'ov_dialog_inner_title', Loc ('People with access'));
        let listDiv = AddDiv (section, 'ov_share_people ov_thin_scrollbar');
        if (model.allowedEmails.length === 0) {
            AddDiv (listDiv, 'ov_share_person', Loc ('Only you'));
        }
        for (let email of model.allowedEmails) {
            let personDiv = AddDiv (listDiv, 'ov_share_person');
            AddTextDiv (personDiv, 'ov_share_person_email', email);
            let removeButton = AddDomElement (personDiv, 'button', 'ov_account_button outline', Loc ('Remove'));
            removeButton.setAttribute ('aria-label', FLoc ('Remove {0}', email));
            removeButton.addEventListener ('click', () => {
                Change ('PATCH', '', { removeEmails : [email] });
            });
        }

        let form = AddDomElement (section, 'form', 'ov_account_form');
        let inputsDiv = AddDiv (form, 'ov_account_form_inputs');
        let input = AddDomElement (inputsDiv, 'input', 'ov_dialog_text ov_account_input');
        input.setAttribute ('type', 'text');
        input.setAttribute ('placeholder', Loc ('Add people by email'));
        input.setAttribute ('aria-label', Loc ('Add people by email'));
        AddDomElement (form, 'button', 'ov_account_button', Loc ('Add')).setAttribute ('type', 'submit');
        form.addEventListener ('submit', async (ev) => {
            ev.preventDefault ();
            let text = input.value;
            let emails = text.split (/[\s,;]+/).filter ((email) => email.length > 0);
            if (emails.length === 0) {
                return;
            }
            let isChanged = await Change ('PATCH', '', { addEmails : emails });
            let newInput = settingsDiv.querySelector ('input.ov_account_input');
            if (newInput !== null) {
                newInput.value = isChanged ? '' : text;
                newInput.focus ();
            }
        });
    }

    function AddLink (parentDiv)
    {
        let isPublic = model.visibility === 'public';
        let section = AddDiv (parentDiv, 'ov_dialog_section');
        AddDiv (section, 'ov_dialog_inner_title', Loc ('Link'));
        if (!isPublic) {
            let options = [Loc ('Only people with access'), Loc ('Anyone with the link')];
            AddSelect (section, options, linkAccessValues.indexOf (model.linkAccess), (index) => {
                Change ('PATCH', '', { linkAccess : linkAccessValues[index] });
            });
        }
        let url = GetModelLink (model);
        let linkDiv = AddDiv (section, 'ov_share_link');
        AddCopyableTextInput (linkDiv, () => url).value = url;
        if (!isPublic) {
            let resetDiv = AddDiv (section, 'ov_account_link', Loc ('Reset link (the current one stops working)'));
            resetDiv.addEventListener ('click', () => {
                Change ('POST', '/reset-link');
            });
        }
    }

    function Fill ()
    {
        ClearDomElement (settingsDiv);
        let options = [Loc ('Private'), Loc ('Public, listed on the site for everyone')];
        AddSelect (settingsDiv, options, visibilityValues.indexOf (model.visibility), (index) => {
            Change ('PATCH', '', { visibility : visibilityValues[index] });
        });
        if (model.visibility !== 'public') {
            AddPeople (settingsDiv);
        }
        AddLink (settingsDiv);
        dialog.Resize ();
    }

    dialog.Open ();
    Fill ();
    return dialog;
}
