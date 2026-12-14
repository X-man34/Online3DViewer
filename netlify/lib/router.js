import { randomBytes, randomUUID } from 'node:crypto';
import { ModelFileExtensions } from '../../source/website/modelfileformats.js';
import { CanOpenModel, IsSameSecret, LinkAccess, ListVisibleModels, ModelStatus, Visibility } from './access.js';
import { SessionManager, VerifyGoogleCredential } from './auth.js';
import { NormalizeEmail } from './config.js';
import { ModelRepository } from './store.js';

const maxNameLength = 100;
const maxAllowedEmails = 200;

class HttpError extends Error
{
    constructor (status, code, message)
    {
        super (message);
        this.status = status;
        this.code = code;
    }
}

function JsonResponse (status, body, headers)
{
    return new Response (JSON.stringify (body), {
        status : status,
        headers : {
            'content-type' : 'application/json; charset=utf-8',
            'cache-control' : 'no-store',
            ...headers
        }
    });
}

export function ErrorResponse (status, code, message)
{
    return JsonResponse (status, { error : code, message : message });
}

function BadRequest (message)
{
    return new HttpError (400, 'bad_request', message);
}

function NotFound ()
{
    return new HttpError (404, 'not_found', 'Not found.');
}

async function ReadBody (request)
{
    if (!(request.headers.get ('content-type') || '').startsWith ('application/json')) {
        throw BadRequest ('The request must be JSON.');
    }
    let body = null;
    try {
        body = await request.json ();
    } catch (error) {
        throw BadRequest ('The request is not valid JSON.');
    }
    if (body === null || typeof body !== 'object' || Array.isArray (body)) {
        throw BadRequest ('The request must be a JSON object.');
    }
    return body;
}

// Makes sure that other sites can't act for the user.
function CheckOrigin (request)
{
    // Pages can't forge this header, and unlike the host name it's not affected by proxies.
    let fetchSite = request.headers.get ('sec-fetch-site');
    if (fetchSite === 'same-origin') {
        return;
    }
    let origin = request.headers.get ('origin');
    if (fetchSite !== null || origin === null || !URL.canParse (origin) || new URL (origin).host !== new URL (request.url).host) {
        throw new HttpError (403, 'wrong_origin', 'The request came from another site.');
    }
}

function ParseEmail (email)
{
    if (typeof email !== 'string' || email.length > 254) {
        throw BadRequest ('Enter a valid email address.');
    }
    let normalized = NormalizeEmail (email);
    if (!/^[^\s@,;:<>()"]+@[^\s@,;:<>()"]+\.[^\s@,;:<>()"]+$/.test (normalized)) {
        throw BadRequest ('Enter a valid email address.');
    }
    return normalized;
}

function ParseEmails (emails)
{
    if (!Array.isArray (emails)) {
        throw BadRequest ('Enter a list of email addresses.');
    }
    return emails.map (ParseEmail);
}

function ParseName (name)
{
    if (typeof name !== 'string' || name.trim ().length === 0 || name.trim ().length > maxNameLength) {
        throw BadRequest ('Enter a name of at most ' + maxNameLength + ' characters.');
    }
    return name.trim ();
}

function ParseOption (value, options)
{
    if (!Object.values (options).includes (value)) {
        throw BadRequest ('Unknown option.');
    }
    return value;
}

function ParseFileName (fileName)
{
    if (typeof fileName !== 'string') {
        throw BadRequest ('The file name is missing.');
    }
    let parts = fileName.split ('.');
    let extension = parts.length > 1 ? parts.pop ().toLowerCase () : '';
    if (!ModelFileExtensions.includes (extension)) {
        throw BadRequest ('This file type is not supported.');
    }
    let baseName = parts.join ('.').replace (/[^a-zA-Z0-9_-]+/g, '_').substring (0, 100);
    return (baseName || 'model') + '.' + extension;
}

function CreateSlug (name, models)
{
    let base = name.toLowerCase ().replace (/[^a-z0-9]+/g, '-').replace (/^-+|-+$/g, '') || 'model';
    let slug = base;
    for (let i = 2; models.some ((model) => model.slug === slug); i++) {
        slug = base + '-' + i;
    }
    return slug;
}

function CreateShareToken ()
{
    return randomBytes (24).toString ('base64url');
}

function FindModelById (models, id)
{
    let model = models.find ((current) => current.id === id);
    if (model === undefined) {
        throw NotFound ();
    }
    return model;
}

function GetViewerModel (model)
{
    return {
        slug : model.slug,
        displayName : model.displayName,
        visibility : model.visibility
    };
}

// For people who can open the model. Like in other sharing systems, they can pass on the link
// of a private model, but it still works only for people with access. Visitors of a public
// model don't get it, because it would keep working for them if the model became private.
function GetOpenedModel (model)
{
    if (model.visibility === Visibility.Public) {
        return GetViewerModel (model);
    }
    return { ...GetViewerModel (model), shareToken : model.shareToken };
}

function GetAdminModel (model)
{
    return {
        ...GetViewerModel (model),
        id : model.id,
        fileName : model.objectKey.split ('/').pop (),
        size : model.size,
        status : model.status,
        linkAccess : model.linkAccess,
        shareToken : model.shareToken,
        allowedEmails : model.allowedEmails,
        createdAt : model.createdAt
    };
}

export class ApiRouter
{
    constructor ({ config, objectStore, googleKeySet, getTime = Date.now })
    {
        this.config = config;
        this.objectStore = objectStore;
        this.googleKeySet = googleKeySet;
        this.getTime = getTime;
        this.models = new ModelRepository (objectStore);
        this.sessions = new SessionManager (config.sessionSecret, config.adminEmails);
        this.routes = [
            ['GET', '/api/me', this.GetMe],
            ['POST', '/api/auth/google', this.SignInWithGoogle],
            ['POST', '/api/auth/logout', this.SignOut],
            ['GET', '/api/models', this.ListModels],
            ['GET', '/api/models/:slug/open', this.OpenModel],
            ['GET', '/api/share/:token', this.OpenSharedModel],
            ['GET', '/api/admin/models', this.ListAdminModels],
            ['POST', '/api/admin/models', this.CreateModel],
            ['PATCH', '/api/admin/models/:id', this.ChangeModel],
            ['DELETE', '/api/admin/models/:id', this.DeleteModel],
            ['POST', '/api/admin/models/:id/replace', this.ReplaceFile],
            ['POST', '/api/admin/models/:id/complete', this.CompleteUpload],
            ['POST', '/api/admin/models/:id/reset-link', this.ResetLink]
        ];
    }

    async Handle (request)
    {
        try {
            let url = new URL (request.url);
            let { handler, parameter } = this.FindRoute (request.method, url.pathname);
            if (request.method !== 'GET') {
                CheckOrigin (request);
            }
            let user = await this.sessions.GetUser (request);
            if (url.pathname.startsWith ('/api/admin/') && (user === null || !user.isAdmin)) {
                throw new HttpError (user === null ? 401 : 403, 'admin_only', 'Only the site owner can do this.');
            }
            return await handler.call (this, {
                request : request,
                parameter : parameter,
                user : user,
                isSecure : !['localhost', '127.0.0.1'].includes (url.hostname)
            });
        } catch (error) {
            if (error instanceof HttpError) {
                return ErrorResponse (error.status, error.code, error.message);
            }
            console.error ('[api]', error);
            return ErrorResponse (500, 'server_error', 'Something went wrong on the server.');
        }
    }

    FindRoute (method, pathName)
    {
        let pathParts = pathName.split ('/');
        for (let [routeMethod, routePath, handler] of this.routes) {
            let routeParts = routePath.split ('/');
            if (routeMethod !== method || routeParts.length !== pathParts.length) {
                continue;
            }
            let parameter = null;
            let isMatching = routeParts.every ((routePart, index) => {
                if (routePart.startsWith (':')) {
                    parameter = pathParts[index];
                    return true;
                }
                return routePart === pathParts[index];
            });
            if (isMatching) {
                return { handler, parameter };
            }
        }
        throw NotFound ();
    }

    async GetMe ({ user })
    {
        return JsonResponse (200, {
            user : user,
            googleClientId : this.config.googleClientId
        });
    }

    async SignInWithGoogle ({ request, isSecure })
    {
        let body = await ReadBody (request);
        if (typeof body.credential !== 'string') {
            throw BadRequest ('The Google credential is missing.');
        }
        let email = await VerifyGoogleCredential (body.credential, this.config.googleClientId, this.googleKeySet);
        if (email === null) {
            throw new HttpError (401, 'sign_in_failed', 'Google sign-in failed. Please try again.');
        }
        return await this.CreateSession (email, isSecure);
    }

    async CreateSession (email, isSecure)
    {
        return JsonResponse (200, { user : this.sessions.CreateUser (email) }, {
            'set-cookie' : await this.sessions.CreateCookie (email, isSecure)
        });
    }

    async SignOut ({ isSecure })
    {
        return JsonResponse (200, { ok : true }, {
            'set-cookie' : this.sessions.CreateExpiredCookie (isSecure)
        });
    }

    async ListModels ({ user })
    {
        let { publicModels, privateModels } = ListVisibleModels (await this.models.GetModels (), user);
        return JsonResponse (200, {
            publicModels : publicModels.map (GetViewerModel),
            privateModels : privateModels.map (GetViewerModel)
        });
    }

    async OpenModel ({ parameter, user })
    {
        let models = await this.models.GetModels ();
        let model = models.find ((current) => current.slug === parameter);
        // Names are easy to guess, so a private model looks the same as a missing one.
        if (model === undefined || !CanOpenModel (model, user, null)) {
            throw NotFound ();
        }
        return await this.CreateOpenResponse (model, user);
    }

    async OpenSharedModel ({ parameter, user })
    {
        let models = await this.models.GetModels ();
        let model = models.find ((current) => {
            return current.status === ModelStatus.Ready && IsSameSecret (current.shareToken, parameter);
        });
        if (model === undefined) {
            throw NotFound ();
        }
        if (!CanOpenModel (model, user, parameter)) {
            if (user === null) {
                throw new HttpError (401, 'sign_in_required', 'Sign in to open this model.');
            }
            throw new HttpError (403, 'no_access', 'This model is not shared with ' + user.email + '.');
        }
        return await this.CreateOpenResponse (model, user);
    }

    async CreateOpenResponse (model, user)
    {
        let isAdmin = user !== null && user.isAdmin;
        return JsonResponse (200, {
            model : isAdmin ? GetAdminModel (model) : GetOpenedModel (model),
            url : await this.objectStore.GetDownloadUrl (model.objectKey)
        });
    }

    async ListAdminModels ()
    {
        let models = await this.models.GetModels ();
        return JsonResponse (200, { models : models.map (GetAdminModel) });
    }

    async CreateModel ({ request })
    {
        let body = await ReadBody (request);
        let id = randomUUID ();
        let newModel = {
            id : id,
            slug : null,
            displayName : ParseName (body.displayName),
            objectKey : 'models/' + id + '/' + ParseFileName (body.fileName),
            size : 0,
            status : ModelStatus.Uploading,
            visibility : ParseOption (body.visibility || Visibility.Private, Visibility),
            linkAccess : LinkAccess.Restricted,
            shareToken : CreateShareToken (),
            allowedEmails : [],
            createdAt : new Date (this.getTime ()).toISOString ()
        };
        await this.models.Update ((models) => {
            newModel.slug = CreateSlug (newModel.displayName, models);
            models.push (newModel);
        });
        return JsonResponse (201, {
            model : GetAdminModel (newModel),
            uploadUrl : await this.objectStore.GetUploadUrl (newModel.objectKey)
        });
    }

    async CompleteUpload ({ parameter })
    {
        let uploadedModel = FindModelById (await this.models.GetModels (), parameter);
        let oldKey = uploadedModel.objectKey;
        let newKey = uploadedModel.replacementKey || oldKey;
        let size = await this.objectStore.GetSize (newKey);
        if (size === null) {
            throw new HttpError (409, 'not_uploaded', 'The file has not been uploaded.');
        }
        let response = await this.UpdateModel (parameter, (model) => {
            if ((model.replacementKey || model.objectKey) !== newKey) {
                throw new HttpError (409, 'changed', 'The file was replaced again in the meantime.');
            }
            model.objectKey = newKey;
            model.size = size;
            model.status = ModelStatus.Ready;
            delete model.replacementKey;
        });
        if (oldKey !== newKey) {
            await this.DeleteUnusedFile (oldKey);
        }
        return response;
    }

    // The current file stays in use until the upload of the new one is completed.
    async ReplaceFile ({ request, parameter })
    {
        let body = await ReadBody (request);
        let newKey = 'models/' + parameter + '/' + randomUUID () + '/' + ParseFileName (body.fileName);
        let abandonedKey = await this.models.Update ((models) => {
            let model = FindModelById (models, parameter);
            let previousKey = model.replacementKey;
            model.replacementKey = newKey;
            return previousKey;
        });
        if (abandonedKey) {
            await this.DeleteUnusedFile (abandonedKey);
        }
        return JsonResponse (200, { uploadUrl : await this.objectStore.GetUploadUrl (newKey) });
    }

    // The change is already saved at this point, so a leftover file is not an error for the user.
    async DeleteUnusedFile (key)
    {
        try {
            await this.objectStore.Delete (key);
        } catch (error) {
            console.error ('[api] failed to delete unused file ' + key + ':', error);
        }
    }

    async ChangeModel ({ request, parameter })
    {
        let body = await ReadBody (request);
        let displayName = body.displayName === undefined ? null : ParseName (body.displayName);
        let visibility = body.visibility === undefined ? null : ParseOption (body.visibility, Visibility);
        let linkAccess = body.linkAccess === undefined ? null : ParseOption (body.linkAccess, LinkAccess);
        let addEmails = body.addEmails === undefined ? [] : ParseEmails (body.addEmails);
        let removeEmails = body.removeEmails === undefined ? [] : ParseEmails (body.removeEmails);

        return await this.UpdateModel (parameter, (model) => {
            model.displayName = displayName || model.displayName;
            model.visibility = visibility || model.visibility;
            model.linkAccess = linkAccess || model.linkAccess;
            let emails = new Set ([...model.allowedEmails, ...addEmails]);
            for (let email of removeEmails) {
                emails.delete (email);
            }
            if (emails.size > maxAllowedEmails) {
                throw BadRequest ('A model can be shared with at most ' + maxAllowedEmails + ' people.');
            }
            model.allowedEmails = [...emails];
        });
    }

    async ResetLink ({ parameter })
    {
        return await this.UpdateModel (parameter, (model) => {
            model.shareToken = CreateShareToken ();
        });
    }

    async UpdateModel (id, onModel)
    {
        let updatedModel = await this.models.Update ((models) => {
            let model = FindModelById (models, id);
            onModel (model);
            return model;
        });
        return JsonResponse (200, { model : GetAdminModel (updatedModel) });
    }

    async DeleteModel ({ parameter })
    {
        let deletedModel = await this.models.Update ((models) => {
            let model = FindModelById (models, parameter);
            models.splice (models.indexOf (model), 1);
            return model;
        });
        // From this point nobody can open the model, even if removing the file fails.
        await this.objectStore.Delete (deletedModel.objectKey);
        if (deletedModel.replacementKey) {
            await this.DeleteUnusedFile (deletedModel.replacementKey);
        }
        return JsonResponse (200, { ok : true });
    }
}
