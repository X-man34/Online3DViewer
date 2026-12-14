import { CreateApiHandler } from '../lib/api.js';

const handler = CreateApiHandler (process.env);

export default async function (request)
{
    return await handler (request);
}

export const config = {
    path : '/api/*',
    rateLimit : {
        windowLimit : 100,
        windowSize : 60,
        aggregateBy : ['ip', 'domain']
    }
};
