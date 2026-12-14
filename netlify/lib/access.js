import { createHash, timingSafeEqual } from 'node:crypto';

export const ModelStatus =
{
    Uploading : 'uploading',
    Ready : 'ready'
};

export const Visibility =
{
    Public : 'public',
    Private : 'private'
};

export const LinkAccess =
{
    Restricted : 'restricted',
    Anyone : 'anyone'
};

export function IsSameSecret (a, b)
{
    if (typeof a !== 'string' || typeof b !== 'string') {
        return false;
    }
    let aHash = createHash ('sha256').update (a).digest ();
    let bHash = createHash ('sha256').update (b).digest ();
    return timingSafeEqual (aHash, bHash);
}

// The user is null for visitors, otherwise { email, isAdmin }.
// The share token is null when the model wasn't opened by its sharing link.
export function CanOpenModel (model, user, shareToken)
{
    if (model.status !== ModelStatus.Ready) {
        return false;
    }
    if (model.visibility === Visibility.Public) {
        return true;
    }
    if (user !== null && (user.isAdmin || model.allowedEmails.includes (user.email))) {
        return true;
    }
    return model.linkAccess === LinkAccess.Anyone && IsSameSecret (model.shareToken, shareToken);
}

export function ListVisibleModels (models, user)
{
    let visibleModels = models.filter ((model) => CanOpenModel (model, user, null));
    return {
        publicModels : visibleModels.filter ((model) => model.visibility === Visibility.Public),
        privateModels : visibleModels.filter ((model) => model.visibility !== Visibility.Public)
    };
}
