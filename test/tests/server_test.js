import * as assert from 'assert';
import { generateKeyPair } from 'jose';
import { GetConfigProblems } from '../../netlify/lib/config.js';
import { CreateApiHandler } from '../../netlify/lib/api.js';
import { ModelRepository, R2ObjectStore } from '../../netlify/lib/store.js';
import { CreateTestServer, MemoryObjectStore } from '../utils/servertestutils.js';

export default function suite ()
{

describe ('Server Access', function () {
    let server = null;
    let cookies = null;
    let models = null;

    beforeEach (async function () {
        server = await CreateTestServer ();
        cookies = {
            visitor : null,
            stranger : await server.SignIn ('stranger@example.com'),
            invited : await server.SignIn ('Invited@Example.com'),
            owner : await server.SignIn ('owner@example.com')
        };
        models = {
            public : await server.AddModel (cookies.owner, 'Public Model', { visibility : 'public' }),
            restricted : await server.AddModel (cookies.owner, 'Restricted Model', { addEmails : [' INVITED@example.com '] }),
            anyone : await server.AddModel (cookies.owner, 'Anyone Model', { linkAccess : 'anyone' })
        };
    });

    async function CheckStatuses (getPath, expected)
    {
        for (let modelName of Object.keys (expected)) {
            for (let userName of Object.keys (expected[modelName])) {
                let response = await server.Send ('GET', getPath (models[modelName]), { cookie : cookies[userName] });
                assert.strictEqual (response.status, expected[modelName][userName], modelName + ' / ' + userName);
                assert.strictEqual (response.body.url !== undefined, response.status === 200);
            }
        }
    }

    it ('Open By Name', async function () {
        await CheckStatuses ((model) => '/api/models/' + model.slug + '/open', {
            public : { visitor : 200, stranger : 200, invited : 200, owner : 200 },
            restricted : { visitor : 404, stranger : 404, invited : 200, owner : 200 },
            anyone : { visitor : 404, stranger : 404, invited : 404, owner : 200 }
        });
    });

    it ('Open By Sharing Link', async function () {
        await CheckStatuses ((model) => '/api/share/' + model.shareToken, {
            public : { visitor : 200, stranger : 200, invited : 200, owner : 200 },
            restricted : { visitor : 401, stranger : 403, invited : 200, owner : 200 },
            anyone : { visitor : 200, stranger : 200, invited : 200, owner : 200 }
        });
        assert.strictEqual ((await server.Send ('GET', '/api/share/wrong', { cookie : cookies.owner })).status, 404);
    });

    it ('Model List', async function () {
        async function GetNames (cookie)
        {
            let { body } = await server.Send ('GET', '/api/models', { cookie });
            return [body.publicModels, body.privateModels].map ((list) => list.map ((model) => model.slug));
        }
        assert.deepStrictEqual (await GetNames (cookies.visitor), [['public-model'], []]);
        assert.deepStrictEqual (await GetNames (cookies.stranger), [['public-model'], []]);
        assert.deepStrictEqual (await GetNames (cookies.invited), [['public-model'], ['restricted-model']]);
        assert.deepStrictEqual (await GetNames (cookies.owner), [['public-model'], ['restricted-model', 'anyone-model']]);
    });

    it ('Viewers Get No Sharing Details', async function () {
        let expectedKeys = ['displayName', 'slug', 'visibility'];
        let opened = await server.Send ('GET', '/api/share/' + models.restricted.shareToken, { cookie : cookies.invited });
        assert.deepStrictEqual (Object.keys (opened.body.model).sort (), [...expectedKeys.slice (0, 1), 'shareToken', ...expectedKeys.slice (1)]);
        let openedByName = await server.Send ('GET', '/api/models/restricted-model/open', { cookie : cookies.invited });
        assert.strictEqual (openedByName.body.model.shareToken, models.restricted.shareToken);
        let openedPublic = await server.Send ('GET', '/api/models/public-model/open');
        assert.deepStrictEqual (Object.keys (openedPublic.body.model).sort (), expectedKeys);
        let list = await server.Send ('GET', '/api/models', { cookie : cookies.invited });
        for (let model of [...list.body.publicModels, ...list.body.privateModels]) {
            assert.deepStrictEqual (Object.keys (model).sort (), expectedKeys);
        }
    });

    it ('Removed People Lose Access With Their Existing Session', async function () {
        await server.Send ('PATCH', '/api/admin/models/' + models.restricted.id, {
            cookie : cookies.owner,
            body : { removeEmails : ['invited@example.com'] }
        });
        let path = '/api/share/' + models.restricted.shareToken;
        assert.strictEqual ((await server.Send ('GET', path, { cookie : cookies.invited })).status, 403);
    });

    it ('Reset Link', async function () {
        let reset = await server.Send ('POST', '/api/admin/models/' + models.anyone.id + '/reset-link', { cookie : cookies.owner });
        assert.notStrictEqual (reset.body.model.shareToken, models.anyone.shareToken);
        assert.strictEqual ((await server.Send ('GET', '/api/share/' + models.anyone.shareToken)).status, 404);
        assert.strictEqual ((await server.Send ('GET', '/api/share/' + reset.body.model.shareToken)).status, 200);
    });

    it ('Making A Model Private Hides It', async function () {
        await server.Send ('PATCH', '/api/admin/models/' + models.public.id, {
            cookie : cookies.owner,
            body : { visibility : 'private' }
        });
        assert.strictEqual ((await server.Send ('GET', '/api/models/public-model/open')).status, 404);
        assert.strictEqual ((await server.Send ('GET', '/api/share/' + models.public.shareToken)).status, 401);
    });

    it ('Admin Routes Are Only For The Owner', async function () {
        let path = '/api/admin/models/' + models.restricted.id;
        let routes = [
            ['GET', '/api/admin/models'],
            ['POST', '/api/admin/models', { displayName : 'x', fileName : 'x.glb' }],
            ['PATCH', path, { visibility : 'public' }],
            ['DELETE', path],
            ['POST', path + '/complete'],
            ['POST', path + '/replace', { fileName : 'x.glb' }],
            ['POST', path + '/reset-link']
        ];
        for (let [method, route, body] of routes) {
            assert.strictEqual ((await server.Send (method, route, { body })).status, 401);
            assert.strictEqual ((await server.Send (method, route, { body : body, cookie : cookies.invited })).status, 403);
        }
        assert.strictEqual ((await server.Send ('GET', '/api/admin/models', { cookie : cookies.owner })).body.models.length, 3);
    });
});

describe ('Server Models', function () {
    let server = null;
    let owner = null;

    beforeEach (async function () {
        server = await CreateTestServer ();
        owner = await server.SignIn ('owner@example.com');
    });

    it ('New Models Are Private And Not Openable Until Uploaded', async function () {
        let created = await server.Send ('POST', '/api/admin/models', {
            cookie : owner,
            body : { displayName : 'My Part', fileName : '../my part (v2).final.STEP' }
        });
        assert.strictEqual (created.status, 201);
        assert.strictEqual (created.body.model.visibility, 'private');
        assert.strictEqual (created.body.model.linkAccess, 'restricted');
        assert.strictEqual (created.body.model.fileName, '_my_part_v2_final.step');

        let path = '/api/admin/models/' + created.body.model.id + '/complete';
        assert.strictEqual ((await server.Send ('POST', path, { cookie : owner })).status, 409);
        assert.strictEqual ((await server.Send ('GET', '/api/models/my-part/open', { cookie : owner })).status, 404);
    });

    it ('Names Are Unique And Stay The Same After Renaming', async function () {
        let first = await server.AddModel (owner, 'Senior Design');
        let second = await server.AddModel (owner, 'senior-design', { displayName : 'Renamed' });
        assert.strictEqual (first.slug, 'senior-design');
        assert.strictEqual (second.slug, 'senior-design-2');
        assert.strictEqual (second.displayName, 'Renamed');
        assert.strictEqual (second.size, 1234);
    });

    it ('Invalid Input', async function () {
        let model = await server.AddModel (owner, 'Model');
        let path = '/api/admin/models/' + model.id;
        let requests = [
            ['POST', '/api/admin/models', { displayName : 'x', fileName : 'page.html' }],
            ['POST', '/api/admin/models', { displayName : 'x', fileName : 'x.zip' }],
            ['POST', '/api/admin/models', { displayName : ' ', fileName : 'x.glb' }],
            ['PATCH', path, { visibility : 'everyone' }],
            ['PATCH', path, { addEmails : ['not an email'] }],
            ['PATCH', path, { addEmails : ['a@example.com, b@example.com'] }],
            ['PATCH', path, { addEmails : 'a@example.com' }],
            ['PATCH', path, []]
        ];
        for (let [method, route, body] of requests) {
            assert.strictEqual ((await server.Send (method, route, { body : body, cookie : owner })).status, 400);
        }
        assert.strictEqual ((await server.Send ('PATCH', '/api/admin/models/missing', { body : {}, cookie : owner })).status, 404);
    });

    it ('Delete', async function () {
        let model = await server.AddModel (owner, 'Model');
        assert.strictEqual (server.store.files.size, 1);
        assert.strictEqual ((await server.Send ('DELETE', '/api/admin/models/' + model.id, { cookie : owner })).status, 200);
        assert.strictEqual (server.store.files.size, 0);
        assert.strictEqual ((await server.Send ('GET', '/api/share/' + model.shareToken, { cookie : owner })).status, 404);
    });

    it ('Replace File', async function () {
        function GetKey (url)
        {
            return url.replace (/^https:\/\/storage.example\/(get|put)\//, '');
        }

        async function GetOpenedKey (model)
        {
            return GetKey ((await server.Send ('GET', '/api/share/' + model.shareToken, { cookie : owner })).body.url);
        }

        let model = await server.AddModel (owner, 'Model', { addEmails : ['a@example.com'] });
        let path = '/api/admin/models/' + model.id;
        let oldKey = await GetOpenedKey (model);
        assert.strictEqual ((await server.Send ('POST', path + '/replace', { cookie : owner, body : { fileName : 'x.zip' } })).status, 400);

        // An abandoned and an unfinished replacement doesn't affect the current file.
        let abandoned = GetKey ((await server.Send ('POST', path + '/replace', { cookie : owner, body : { fileName : 'part.glb' } })).body.uploadUrl);
        server.store.files.set (abandoned, 1);
        let newKey = GetKey ((await server.Send ('POST', path + '/replace', { cookie : owner, body : { fileName : 'new.step' } })).body.uploadUrl);
        assert.strictEqual ((await server.Send ('POST', path + '/complete', { cookie : owner })).status, 409);
        assert.strictEqual (await GetOpenedKey (model), oldKey);

        server.store.files.set (newKey, 99);
        let completed = await server.Send ('POST', path + '/complete', { cookie : owner });
        assert.deepStrictEqual (completed.body.model, { ...model, fileName : 'new.step', size : 99 });
        assert.strictEqual (await GetOpenedKey (model), newKey);
        assert.deepStrictEqual ([...server.store.files.keys ()], [newKey]);

        // Completing again, for example after a lost answer, changes nothing.
        assert.strictEqual ((await server.Send ('POST', path + '/complete', { cookie : owner })).status, 200);
        assert.deepStrictEqual ([...server.store.files.keys ()], [newKey]);
    });

    it ('Concurrent Changes Are All Kept', async function () {
        let repository = new ModelRepository (new MemoryObjectStore ());
        await Promise.all ([1, 2, 3].map ((id) => repository.Update ((models) => {
            models.push ({ id });
        })));
        let ids = (await repository.GetModels ()).map ((model) => model.id);
        assert.deepStrictEqual (ids.sort (), [1, 2, 3]);
    });
});

describe ('Server Sign In', function () {
    let server = null;

    beforeEach (async function () {
        server = await CreateTestServer ();
    });

    it ('Session Cookie', async function () {
        let credential = await server.CreateGoogleCredential ('Owner@Example.com');
        let response = await server.Send ('POST', '/api/auth/google', { body : { credential } });
        for (let attribute of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/']) {
            assert.ok (response.setCookie.includes (attribute));
        }
        let me = await server.Send ('GET', '/api/me', { cookie : 'other=1; ' + response.cookie });
        assert.deepStrictEqual (me.body.user, { email : 'owner@example.com', isAdmin : true });

        let tampered = await server.Send ('GET', '/api/me', { cookie : response.cookie.slice (0, -10) + 'AAAAAAAAAA' });
        assert.strictEqual (tampered.body.user, null);
        let signedOut = await server.Send ('POST', '/api/auth/logout', { cookie : response.cookie });
        assert.ok (signedOut.setCookie.startsWith ('ov_session=;') && signedOut.setCookie.includes ('Max-Age=0'));
    });

    it ('Unacceptable Google Credentials', async function () {
        let otherKeys = await generateKeyPair ('RS256');
        let credentials = [
            'garbage',
            await server.CreateGoogleCredential ('owner@example.com', { key : otherKeys.privateKey }),
            await server.CreateGoogleCredential ('owner@example.com', { audience : 'another-site' }),
            await server.CreateGoogleCredential ('owner@example.com', { issuer : 'https://evil.example' }),
            await server.CreateGoogleCredential ('owner@example.com', { expires : '-1h' }),
            await server.CreateGoogleCredential ('owner@example.com', { claims : { email_verified : false } })
        ];
        for (let credential of credentials) {
            let response = await server.Send ('POST', '/api/auth/google', { body : { credential } });
            assert.strictEqual (response.status, 401);
            assert.strictEqual (response.cookie, null);
        }
    });

    it ('Requests From Other Sites Are Refused', async function () {
        let credential = await server.CreateGoogleCredential ('owner@example.com');
        for (let origin of ['https://evil.example', 'null']) {
            let response = await server.Send ('POST', '/api/auth/google', {
                body : { credential },
                headers : { origin }
            });
            assert.strictEqual (response.status, 403);
        }
        for (let fetchSite of ['cross-site', 'same-site', 'none']) {
            let response = await server.Send ('POST', '/api/auth/google', {
                body : { credential },
                headers : { 'sec-fetch-site' : fetchSite }
            });
            assert.strictEqual (response.status, 403);
        }
        let behindProxy = await server.Send ('POST', '/api/auth/google', {
            body : { credential },
            headers : { 'sec-fetch-site' : 'same-origin', 'origin' : 'https://alias.example' }
        });
        assert.strictEqual (behindProxy.status, 200);
        let notJson = await server.Send ('POST', '/api/auth/google', {
            body : { credential },
            headers : { 'content-type' : 'text/plain' }
        });
        assert.strictEqual (notJson.status, 400);
    });
});

describe ('Server Configuration', function () {
    it ('Missing Configuration', async function () {
        assert.strictEqual (GetConfigProblems ({}).length, 7);
        assert.ok (GetConfigProblems ({ SESSION_SECRET : 'short' }).some ((problem) => problem.includes ('32')));

        let originalWarn = console.warn;
        console.warn = () => {};
        let handler = CreateApiHandler ({});
        console.warn = originalWarn;
        assert.strictEqual ((await handler (new Request ('https://viewer.example/api/me'))).status, 503);
    });

    it ('Signed Storage Urls', async function () {
        let store = new R2ObjectStore ({
            accountId : 'account',
            bucket : 'bucket',
            accessKeyId : 'key',
            secretAccessKey : 'do-not-leak'
        });
        let url = new URL (await store.GetDownloadUrl ('models/id/part.glb'));
        assert.strictEqual (url.host, 'account.r2.cloudflarestorage.com');
        assert.strictEqual (url.pathname, '/bucket/models/id/part.glb');
        assert.strictEqual (url.searchParams.get ('X-Amz-Expires'), '300');
        assert.strictEqual (url.searchParams.get ('X-Amz-SignedHeaders'), 'host');
        assert.ok (url.searchParams.has ('X-Amz-Signature'));
        assert.ok (!url.href.includes ('do-not-leak'));
    });
});

}
