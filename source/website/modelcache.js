import { FileSource } from '../engine/io/fileutils.js';
import { ImporterFileList } from '../engine/import/importerfiles.js';

const PersistentCacheName = 'ov-model-files-v1';
const PersistentIndexKey = 'ov_model_cache_index';
const MaxPersistentBytes = 2 * 1024 * 1024 * 1024;
const MaxMemoryModelCount = 4;
const MaxMemoryBytes = 1024 * 1024 * 1024;

// Library files are opened through signed urls. The signature changes every time, but the path
// names one version of the file: a replaced file gets a new path. So the url without its query
// is a key that is safe to keep. Other urls can change content without changing the url, so they
// get no key here.
export function GetVersionedUrlKey (url)
{
    let parsedUrl = null;
    try {
        let base = (typeof window !== 'undefined' ? window.location.href : 'http://localhost/');
        parsedUrl = new URL (url, base);
    } catch (error) {
        return null;
    }
    let params = parsedUrl.searchParams;
    if (!params.has ('X-Amz-Signature') && !params.has ('X-Amz-Credential')) {
        return null;
    }
    return parsedUrl.origin + parsedUrl.pathname;
}

// A key for one file, for the in-memory cache of opened models. Returns null for files that
// can't be told apart reliably.
export function GetFileKey (source, data)
{
    if (source === FileSource.Url) {
        let versionedKey = GetVersionedUrlKey (data);
        return 'url:' + (versionedKey !== null ? versionedKey : data);
    } else if (source === FileSource.File) {
        let path = data.webkitRelativePath || data.name;
        return 'file:' + path + ':' + data.size + ':' + data.lastModified;
    }
    return null;
}

// A key for a set of files, in any order. Files unpacked from an archive are left out, because
// the archive itself is in the set.
export function GetFileListKey (files)
{
    let keys = [];
    for (let file of files) {
        if (file.source === FileSource.Decompressed) {
            continue;
        }
        let key = GetFileKey (file.source, file.data);
        if (key === null) {
            return null;
        }
        keys.push (key);
    }
    if (keys.length === 0) {
        return null;
    }
    keys.sort ();
    return keys.join ('\n');
}

function CopyFileList (fileList)
{
    let copy = new ImporterFileList ();
    copy.ExtendFromFileList (fileList);
    return copy;
}

function GetFileListSize (fileList)
{
    let size = 0;
    for (let file of fileList.GetFiles ()) {
        if (file.content !== null && file.content.byteLength !== undefined) {
            size += file.content.byteLength;
        }
    }
    return size;
}

// Opened models, kept in memory for this visit. Showing one again skips the download and the
// import, which is the slow part for CAD files. The model is turned into meshes again each time.
export class OpenedModelCache
{
    constructor ()
    {
        this.entries = new Map ();
    }

    Get (key)
    {
        if (key === null || !this.entries.has (key)) {
            return null;
        }
        let entry = this.entries.get (key);
        this.entries.delete (key);
        this.entries.set (key, entry);
        return {
            fileList : CopyFileList (entry.fileList),
            importResult : entry.importResult
        };
    }

    Put (key, fileList, importResult)
    {
        if (key === null) {
            return;
        }
        let size = GetFileListSize (fileList);
        if (size > MaxMemoryBytes) {
            return;
        }
        this.entries.delete (key);
        this.entries.set (key, {
            fileList : CopyFileList (fileList),
            importResult : importResult,
            size : size
        });
        let totalSize = 0;
        for (let entry of this.entries.values ()) {
            totalSize += entry.size;
        }
        for (let [oldKey, entry] of this.entries) {
            if (this.entries.size <= MaxMemoryModelCount && totalSize <= MaxMemoryBytes) {
                break;
            }
            this.entries.delete (oldKey);
            totalSize -= entry.size;
        }
    }

    Clear ()
    {
        this.entries.clear ();
    }
}

// Downloaded library files, kept in the browser's Cache Storage so they survive reloads.
// The least recently used files are removed when the cache gets too big.
export class DownloadedFileCache
{
    constructor ()
    {
        this.isAvailable = (typeof window !== 'undefined' && window.isSecureContext && typeof caches !== 'undefined');
    }

    IsAvailable ()
    {
        return this.isAvailable;
    }

    // Fills in the content of url files found in the cache. Returns the keys that were found.
    async FillInputFiles (inputFiles)
    {
        let foundKeys = new Set ();
        if (!this.isAvailable) {
            return foundKeys;
        }
        for (let inputFile of inputFiles) {
            if (inputFile.source !== FileSource.Url || inputFile.content !== null) {
                continue;
            }
            let key = GetVersionedUrlKey (inputFile.data);
            if (key === null) {
                continue;
            }
            let content = await this.Get (key);
            if (content !== null) {
                inputFile.content = content;
                foundKeys.add (key);
            }
        }
        return foundKeys;
    }

    async Get (key)
    {
        try {
            let cache = await caches.open (PersistentCacheName);
            let response = await cache.match (key);
            let index = this.ReadIndex ();
            if (response === undefined) {
                if (index[key] !== undefined) {
                    delete index[key];
                    this.WriteIndex (index);
                }
                return null;
            }
            let content = await response.arrayBuffer ();
            // Some browsers, like Brave, can trim or drop stored data. A file with the wrong
            // size is thrown away and downloaded again.
            let expectedSize = (index[key] !== undefined ? index[key].size : null);
            if (content.byteLength === 0 || (expectedSize !== null && content.byteLength !== expectedSize)) {
                await this.Remove (key);
                return null;
            }
            index[key] = { size : content.byteLength, used : Date.now () };
            this.WriteIndex (index);
            return content;
        } catch (error) {
            return null;
        }
    }

    async Put (key, content)
    {
        if (!this.isAvailable || content.byteLength > MaxPersistentBytes / 2) {
            return;
        }
        try {
            let cache = await caches.open (PersistentCacheName);
            let index = this.ReadIndex ();
            delete index[key];
            let keys = Object.keys (index).sort ((a, b) => index[a].used - index[b].used);
            let totalSize = keys.reduce ((sum, current) => sum + index[current].size, 0);
            while (keys.length > 0 && totalSize + content.byteLength > MaxPersistentBytes) {
                let oldKey = keys.shift ();
                totalSize -= index[oldKey].size;
                delete index[oldKey];
                await cache.delete (oldKey);
            }
            await cache.put (key, new Response (content, {
                headers : { 'content-type' : 'application/octet-stream' }
            }));
            index[key] = { size : content.byteLength, used : Date.now () };
            this.WriteIndex (index);
        } catch (error) {
            // The browser can refuse to store more, for example when the disk is full.
        }
    }

    async Remove (key)
    {
        if (!this.isAvailable) {
            return;
        }
        try {
            let cache = await caches.open (PersistentCacheName);
            await cache.delete (key);
        } catch (error) {
            // Already gone.
        }
        let index = this.ReadIndex ();
        delete index[key];
        this.WriteIndex (index);
    }

    async Clear ()
    {
        if (!this.isAvailable) {
            return;
        }
        try {
            await caches.delete (PersistentCacheName);
        } catch (error) {
            // Nothing to clear.
        }
        this.WriteIndex ({});
    }

    ReadIndex ()
    {
        try {
            let index = JSON.parse (window.localStorage.getItem (PersistentIndexKey));
            return (index !== null && typeof index === 'object') ? index : {};
        } catch (error) {
            return {};
        }
    }

    WriteIndex (index)
    {
        try {
            window.localStorage.setItem (PersistentIndexKey, JSON.stringify (index));
        } catch (error) {
            // Without the index the cache still works, it just can't remove old files.
        }
    }
}
