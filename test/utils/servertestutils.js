import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { CreateConfig } from '../../netlify/lib/config.js';
import { ApiRouter } from '../../netlify/lib/router.js';

export const siteUrl = 'https://viewer.example';
export const googleClientId = 'test-client-id';

export class MemoryObjectStore
{
    constructor ()
    {
        this.objects = new Map ();
        this.files = new Map ();
        this.nextEtag = 1;
    }

    async GetJson (key)
    {
        let object = this.objects.get (key);
        return object === undefined ? null : { value : JSON.parse (object.content), etag : object.etag };
    }

    async PutJson (key, value, etag)
    {
        let object = this.objects.get (key);
        if ((object === undefined ? null : object.etag) !== etag) {
            return false;
        }
        this.objects.set (key, { content : JSON.stringify (value), etag : '"' + (this.nextEtag++) + '"' });
        return true;
    }

    async Delete (key)
    {
        this.objects.delete (key);
        this.files.delete (key);
    }

    async GetSize (key)
    {
        return this.files.has (key) ? this.files.get (key) : null;
    }

    async GetDownloadUrl (key)
    {
        return 'https://storage.example/get/' + key;
    }

    async GetUploadUrl (key)
    {
        return 'https://storage.example/put/' + key;
    }
}

export async function CreateTestServer ()
{
    let googleKeys = await generateKeyPair ('RS256');
    let publicKey = await exportJWK (googleKeys.publicKey);
    let server = {
        store : new MemoryObjectStore (),
        googleKeys : googleKeys
    };
    let router = new ApiRouter ({
        config : CreateConfig ({
            ADMIN_EMAILS : 'Owner@example.com',
            SESSION_SECRET : '0123456789abcdef0123456789abcdef',
            GOOGLE_CLIENT_ID : googleClientId
        }),
        objectStore : server.store,
        googleKeySet : createLocalJWKSet ({ keys : [{ ...publicKey, alg : 'RS256' }] })
    });

    server.Send = async (method, path, { body, cookie, headers } = {}) => {
        let response = await router.Handle (new Request (siteUrl + path, {
            method : method,
            headers : {
                ...(method === 'GET' ? {} : { 'origin' : siteUrl }),
                ...(body === undefined ? {} : { 'content-type' : 'application/json' }),
                ...(cookie ? { 'cookie' : cookie } : {}),
                ...headers
            },
            body : body === undefined ? undefined : JSON.stringify (body)
        }));
        let setCookie = response.headers.get ('set-cookie');
        return {
            status : response.status,
            body : await response.json (),
            setCookie : setCookie,
            cookie : setCookie === null ? null : setCookie.split (';')[0]
        };
    };

    server.CreateGoogleCredential = async (email, { claims, key, audience, issuer, expires } = {}) => {
        return await new SignJWT ({ email : email, email_verified : true, ...claims })
            .setProtectedHeader ({ alg : 'RS256' })
            .setIssuer (issuer || 'https://accounts.google.com')
            .setAudience (audience || googleClientId)
            .setIssuedAt ()
            .setExpirationTime (expires || '1h')
            .sign (key || googleKeys.privateKey);
    };

    server.SignIn = async (email) => {
        let credential = await server.CreateGoogleCredential (email);
        let response = await server.Send ('POST', '/api/auth/google', { body : { credential } });
        return response.cookie;
    };

    server.AddModel = async (cookie, displayName, changes) => {
        let created = await server.Send ('POST', '/api/admin/models', {
            cookie : cookie,
            body : { displayName : displayName, fileName : 'part.glb' }
        });
        let path = '/api/admin/models/' + created.body.model.id;
        server.store.files.set (created.body.uploadUrl.replace ('https://storage.example/put/', ''), 1234);
        let completed = await server.Send ('POST', path + '/complete', { cookie });
        if (!changes) {
            return completed.body.model;
        }
        let changed = await server.Send ('PATCH', path, { cookie : cookie, body : changes });
        return changed.body.model;
    };

    return server;
}
