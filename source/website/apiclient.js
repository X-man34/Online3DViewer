export class ApiError extends Error
{
    constructor (status, message)
    {
        super (message);
        this.status = status;
    }
}

export async function CallApi (method, path, body)
{
    let options = { method : method };
    if (body !== undefined) {
        options.headers = { 'Content-Type' : 'application/json' };
        options.body = JSON.stringify (body);
    }

    let response = null;
    try {
        response = await fetch ('/api/' + path, options);
    } catch (error) {
        throw new ApiError (0, 'Could not reach the server.');
    }

    // The website also works without the server, in that case the answer is not a json.
    let result = null;
    try {
        result = await response.json ();
    } catch (error) {
        throw new ApiError (response.status, 'The server gave an unexpected answer.');
    }
    if (!response.ok) {
        throw new ApiError (response.status, result.message || 'Something went wrong.');
    }
    return result;
}

export function UploadFile (url, file, onProgress)
{
    return new Promise ((resolve, reject) => {
        let request = new XMLHttpRequest ();
        request.open ('PUT', url, true);
        request.setRequestHeader ('Content-Type', 'application/octet-stream');
        request.upload.addEventListener ('progress', (ev) => {
            if (ev.lengthComputable && ev.total > 0) {
                onProgress (ev.loaded / ev.total);
            }
        });
        request.addEventListener ('load', () => {
            if (request.status >= 200 && request.status < 300) {
                resolve ();
            } else {
                reject (new ApiError (request.status, 'The storage refused the file (HTTP ' + request.status + ').'));
            }
        });
        request.addEventListener ('error', () => {
            reject (new ApiError (0, 'The upload failed. Check your connection and the CORS policy of the bucket.'));
        });
        request.send (file);
    });
}

export function GetModelPageUrl (model)
{
    return new URL ('index.html?model=' + encodeURIComponent (model.slug), window.location.href).href;
}

// The link to pass on to others. Private models need a link that isn't guessable.
export function GetModelLink (model)
{
    if (model.visibility === 'public') {
        return GetModelPageUrl (model);
    }
    return new URL ('index.html?share=' + encodeURIComponent (model.shareToken), window.location.href).href;
}
