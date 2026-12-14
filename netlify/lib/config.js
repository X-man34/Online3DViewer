const requiredVariables = [
    'R2_ACCOUNT_ID',
    'R2_BUCKET',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
    'GOOGLE_CLIENT_ID',
    'ADMIN_EMAILS',
    'SESSION_SECRET'
];

export function NormalizeEmail (email)
{
    return email.trim ().toLowerCase ();
}

export function GetConfigProblems (env)
{
    let problems = [];
    for (let name of requiredVariables) {
        if (!env[name]) {
            problems.push (name + ' is missing');
        }
    }
    if (env.SESSION_SECRET && env.SESSION_SECRET.length < 32) {
        problems.push ('SESSION_SECRET must be at least 32 characters');
    }
    return problems;
}

export function CreateConfig (env)
{
    return {
        r2 : {
            accountId : env.R2_ACCOUNT_ID,
            bucket : env.R2_BUCKET,
            accessKeyId : env.R2_ACCESS_KEY_ID,
            secretAccessKey : env.R2_SECRET_ACCESS_KEY
        },
        googleClientId : env.GOOGLE_CLIENT_ID,
        adminEmails : env.ADMIN_EMAILS.split (',').map (NormalizeEmail).filter ((email) => email.length > 0),
        sessionSecret : env.SESSION_SECRET
    };
}
