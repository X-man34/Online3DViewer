import { createRemoteJWKSet, jwtVerify, SignJWT } from 'jose';
import { NormalizeEmail } from './config.js';

const sessionCookieName = 'ov_session';
const sessionSeconds = 30 * 24 * 60 * 60;
const sessionIssuer = 'online-cad-viewer';

export function CreateGoogleKeySet ()
{
    return createRemoteJWKSet (new URL ('https://www.googleapis.com/oauth2/v3/certs'));
}

// Returns the verified email, or null if the token is not acceptable.
export async function VerifyGoogleCredential (credential, clientId, keySet)
{
    try {
        let { payload } = await jwtVerify (credential, keySet, {
            issuer : ['https://accounts.google.com', 'accounts.google.com'],
            audience : clientId,
            algorithms : ['RS256'],
            requiredClaims : ['exp', 'email']
        });
        if (payload.email_verified !== true || typeof payload.email !== 'string') {
            return null;
        }
        return NormalizeEmail (payload.email);
    } catch (error) {
        if (error.code === 'ERR_JWKS_TIMEOUT' || error.code === undefined) {
            throw error;
        }
        return null;
    }
}

export class SessionManager
{
    constructor (secret, adminEmails)
    {
        this.key = new TextEncoder ().encode (secret);
        this.adminEmails = adminEmails;
    }

    async CreateCookie (email, isSecure)
    {
        let token = await new SignJWT ({ email : email })
            .setProtectedHeader ({ alg : 'HS256' })
            .setIssuer (sessionIssuer)
            .setIssuedAt ()
            .setExpirationTime (sessionSeconds + 's')
            .sign (this.key);
        return this.FormatCookie (token, sessionSeconds, isSecure);
    }

    CreateExpiredCookie (isSecure)
    {
        return this.FormatCookie ('', 0, isSecure);
    }

    FormatCookie (value, maxAge, isSecure)
    {
        let cookie = sessionCookieName + '=' + value + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + maxAge;
        return isSecure ? cookie + '; Secure' : cookie;
    }

    async GetUser (request)
    {
        let token = null;
        for (let cookie of (request.headers.get ('cookie') || '').split (';')) {
            let separator = cookie.indexOf ('=');
            if (cookie.substring (0, separator).trim () === sessionCookieName) {
                token = cookie.substring (separator + 1).trim ();
            }
        }
        if (!token) {
            return null;
        }
        try {
            let { payload } = await jwtVerify (token, this.key, {
                issuer : sessionIssuer,
                algorithms : ['HS256'],
                requiredClaims : ['exp', 'email']
            });
            return this.CreateUser (payload.email);
        } catch (error) {
            return null;
        }
    }

    CreateUser (email)
    {
        return {
            email : email,
            isAdmin : this.adminEmails.includes (email)
        };
    }
}
