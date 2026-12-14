import { AddDiv } from '../engine/viewer/domutils.js';
import { Loc } from '../engine/core/localization.js';
import { CallApi } from './apiclient.js';
import { ButtonDialog } from './dialog.js';
import { AddTextDiv } from './utils.js';

let googleScriptPromise = null;

function LoadGoogleScript ()
{
    if (googleScriptPromise === null) {
        googleScriptPromise = new Promise ((resolve, reject) => {
            let script = document.createElement ('script');
            script.src = 'https://accounts.google.com/gsi/client';
            script.async = true;
            script.onload = () => {
                resolve (window.google.accounts.id);
            };
            script.onerror = () => {
                googleScriptPromise = null;
                script.remove ();
                reject (new Error ('Failed to load Google sign-in.'));
            };
            document.head.appendChild (script);
        });
    }
    return googleScriptPromise;
}

// The account is the answer of the "me" api call.
export function ShowSignInDialog (account, message, onSignedIn)
{
    function OnSignedIn ()
    {
        dialog.Close ();
        onSignedIn ();
    }

    let dialog = new ButtonDialog ();
    let contentDiv = dialog.Init (Loc ('Sign in'), [
        {
            name : Loc ('Cancel'),
            subClass : 'outline',
            onClick () {
                dialog.Close ();
            }
        }
    ]);

    if (message !== null) {
        AddTextDiv (contentDiv, 'ov_dialog_section', message);
    }
    let googleDiv = AddDiv (contentDiv, 'ov_account_google');
    let errorDiv = AddDiv (contentDiv, 'ov_account_error');
    errorDiv.setAttribute ('role', 'alert');
    dialog.Open ();

    LoadGoogleScript ().then ((googleId) => {
        googleId.initialize ({
            client_id : account.googleClientId,
            callback : async (response) => {
                errorDiv.textContent = '';
                try {
                    await CallApi ('POST', 'auth/google', { credential : response.credential });
                    OnSignedIn ();
                } catch (error) {
                    errorDiv.textContent = error.message;
                }
            }
        });
        googleId.renderButton (googleDiv, { theme : 'outline', size : 'large', text : 'signin_with' });
    }).catch ((error) => {
        errorDiv.textContent = error.message;
    });
    return dialog;
}
