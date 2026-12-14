import { AwsClient } from 'aws4fetch';

const modelsKey = 'meta/models.json';
const downloadUrlSeconds = 5 * 60;
const uploadUrlSeconds = 60 * 60;
const maxUpdateAttempts = 5;

export class R2ObjectStore
{
    constructor (r2Config)
    {
        this.baseUrl = 'https://' + r2Config.accountId + '.r2.cloudflarestorage.com/' + r2Config.bucket + '/';
        this.client = new AwsClient ({
            accessKeyId : r2Config.accessKeyId,
            secretAccessKey : r2Config.secretAccessKey,
            service : 's3',
            region : 'auto',
            retries : 2
        });
    }

    async GetJson (key)
    {
        let response = await this.client.fetch (this.baseUrl + key);
        if (response.status === 404) {
            return null;
        }
        this.CheckResponse (response, 'read');
        return {
            value : await response.json (),
            etag : response.headers.get ('etag').replace (/^W\//, '')
        };
    }

    // Writes only if the object is unchanged since it was read (or still doesn't exist
    // when the etag is null). Returns false if somebody else was faster.
    async PutJson (key, value, etag)
    {
        let headers = { 'content-type' : 'application/json' };
        if (etag === null) {
            headers['if-none-match'] = '*';
        } else {
            headers['if-match'] = etag;
        }
        let response = await this.client.fetch (this.baseUrl + key, {
            method : 'PUT',
            headers : headers,
            body : JSON.stringify (value)
        });
        if (response.status === 412 || response.status === 409) {
            return false;
        }
        this.CheckResponse (response, 'write');
        return true;
    }

    async Delete (key)
    {
        let response = await this.client.fetch (this.baseUrl + key, { method : 'DELETE' });
        if (response.status !== 404) {
            this.CheckResponse (response, 'delete');
        }
    }

    async GetSize (key)
    {
        let response = await this.client.fetch (this.baseUrl + key, {
            method : 'HEAD',
            headers : { 'accept-encoding' : 'identity' }
        });
        if (response.status === 404) {
            return null;
        }
        this.CheckResponse (response, 'check');
        return parseInt (response.headers.get ('content-length') || '0', 10);
    }

    async GetDownloadUrl (key)
    {
        return await this.SignUrl (key, 'GET', downloadUrlSeconds);
    }

    async GetUploadUrl (key)
    {
        return await this.SignUrl (key, 'PUT', uploadUrlSeconds);
    }

    async SignUrl (key, method, seconds)
    {
        let url = this.baseUrl + key + '?X-Amz-Expires=' + seconds;
        let signed = await this.client.sign (url, {
            method : method,
            aws : { signQuery : true }
        });
        return signed.url;
    }

    CheckResponse (response, operation)
    {
        if (!response.ok) {
            throw new Error ('R2 ' + operation + ' failed with HTTP ' + response.status);
        }
    }
}

export class ModelRepository
{
    constructor (objectStore)
    {
        this.objectStore = objectStore;
    }

    async GetModels ()
    {
        let stored = await this.objectStore.GetJson (modelsKey);
        return stored === null ? [] : stored.value.models;
    }

    // The callback gets the list of models, modifies it in place, and its return value
    // is returned. It may run more than once if there is a concurrent change.
    async Update (onModels)
    {
        for (let i = 0; i < maxUpdateAttempts; i++) {
            let stored = await this.objectStore.GetJson (modelsKey);
            let models = stored === null ? [] : stored.value.models;
            let result = onModels (models);
            let etag = stored === null ? null : stored.etag;
            if (await this.objectStore.PutJson (modelsKey, { models : models }, etag)) {
                return result;
            }
        }
        throw new Error ('Failed to update models because of concurrent changes');
    }
}
