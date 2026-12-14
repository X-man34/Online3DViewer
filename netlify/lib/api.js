import { CreateGoogleKeySet } from './auth.js';
import { CreateConfig, GetConfigProblems } from './config.js';
import { ApiRouter, ErrorResponse } from './router.js';
import { R2ObjectStore } from './store.js';

export function CreateApiHandler (env)
{
    let problems = GetConfigProblems (env);
    if (problems.length > 0) {
        console.warn ('[api] model library is disabled: ' + problems.join (', ') + '.');
        return async () => {
            return ErrorResponse (503, 'not_configured', 'The model library is not configured.');
        };
    }

    let config = CreateConfig (env);
    let router = new ApiRouter ({
        config : config,
        objectStore : new R2ObjectStore (config.r2),
        googleKeySet : CreateGoogleKeySet ()
    });
    return (request) => {
        return router.Handle (request);
    };
}
