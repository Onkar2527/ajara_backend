const db = require('../../utilities/dbModule');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const mailer = require('../../utilities/mailer');

var userMaster = 'user_master';
var viewUserMaster = 'view_' + userMaster;

// ============================================================================
// FORGOT PASSWORD FEATURE FLAG
// When true  -> Forgot Password flow is enabled (OTP sent via SMTP email)
// When false -> Forgot Password option is hidden and endpoints are disabled
// Set ENABLE_FORGOT_PASSWORD=true / ENABLE_FORGOT_PASSWORD=false in .env
// ============================================================================
function isForgotPasswordEnabled() {
    if (process.env.ENABLE_FORGOT_PASSWORD === undefined) return false;
    const val = String(process.env.ENABLE_FORGOT_PASSWORD).trim().toLowerCase();
    return val === 'true' || val === '1';
}

const OTP_EXPIRY_MS = 10 * 60 * 1000;
const OTP_RESEND_COOLDOWN_MS = 30 * 1000;
const MAX_OTP_ATTEMPTS = 5;
const forgotPasswordStore = new Map();
let cachedEmailColumn = null;

// Helper to check if a string is already a bcrypt hash
function isBcryptHash(str) {
    return typeof str === 'string' && /^\$2[aby]\$[0-9]{2}\$[./A-Za-z0-9]{53}$/.test(str);
}

// Auto-migration: Ensure PASSWORD column in user_master is large enough for bcrypt hashes (VARCHAR(255))
db.executeQuery(`ALTER TABLE user_master MODIFY COLUMN PASSWORD VARCHAR(255)`, '', (err) => {
    if (!err) console.log("[DB] Ensured PASSWORD column in user_master is VARCHAR(255)");
});

async function getUserEmailColumn() {
    if (cachedEmailColumn) return cachedEmailColumn;
    const cols = await db.executeQuery(`SHOW COLUMNS FROM user_master`, '');
    const colNames = (cols || []).map((c) => c.Field);
    if (colNames.includes('EMAIL_ID')) {
        cachedEmailColumn = 'EMAIL_ID';
    } else if (colNames.includes('EMAIL')) {
        cachedEmailColumn = 'EMAIL';
    } else {
        await db.executeQuery(`ALTER TABLE user_master ADD COLUMN EMAIL_ID VARCHAR(255) DEFAULT NULL`, '');
        console.log('[DB] Added EMAIL_ID column to user_master');
        cachedEmailColumn = 'EMAIL_ID';
    }
    return cachedEmailColumn;
}

getUserEmailColumn().catch((err) => {
    console.error('[DB] Failed to verify email column in user_master:', err.message || err);
});

function hashSecretToken(value) {
    const secret = process.env.SECRET || 'fco-forgot-password-secret';
    return crypto.createHash('sha256').update(`${value}:${secret}`).digest('hex');
}

function timingSafeHexEqual(hexA, hexB) {
    if (!hexA || !hexB || hexA.length !== hexB.length) return false;
    return crypto.timingSafeEqual(Buffer.from(hexA, 'hex'), Buffer.from(hexB, 'hex'));
}

function maskEmail(email) {
    const parts = String(email || '').trim().split('@');
    if (parts.length !== 2) return '***';
    const [local, domain] = parts;
    const visible = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
    return `${visible}${'*'.repeat(Math.max(3, local.length - visible.length))}@${domain}`;
}

async function findUserByIdentifier(identifier, supportKey) {
    const emailCol = await getUserEmailColumn();
    const byUsername = await db.executeQueryData(
        `SELECT * FROM user_master WHERE BINARY USER_NAME = ?`,
        [identifier],
        supportKey
    );
    if (byUsername.length === 1) {
        return { user: byUsername[0], emailCol };
    }
    if (byUsername.length > 1) {
        return { errorCode: 400, errorMessage: 'Multiple user accounts found. Please contact administrator.' };
    }

    const byEmail = await db.executeQueryData(
        `SELECT * FROM user_master WHERE LOWER(\`${emailCol}\`) = LOWER(?)`,
        [identifier],
        supportKey
    );
    if (byEmail.length === 1) {
        return { user: byEmail[0], emailCol };
    }
    if (byEmail.length > 1) {
        return { errorCode: 400, errorMessage: 'Multiple accounts use this email. Please enter your Username instead.' };
    }
    return { errorCode: 404, errorMessage: 'No account found with the provided Username or Email.' };
}

async function validatePasswordPolicy(password) {
    const rows = await db.executeQuery('SELECT * FROM password_policy LIMIT 1', '');
    if (!rows || rows.length === 0) return null;
    const policy = rows[0];
    const patternStr = `^(?=(.*[A-Z]){${policy.FR_CAPITAL_LETTERS || 0},})(?=(.*[a-z]){${policy.FR_SMALL_LETTERS || 0},})(?=(.*\\d){${policy.FR_NUMBERS || 0},})(?=(.*[\\W_]){${policy.FR_SYMBOLS || 0},}).{${policy.PASSWORD_LENGTH || 1},}$`;
    const regex = new RegExp(patternStr);
    if (!regex.test(password)) {
        return 'New password does not meet the password policy requirements.';
    }
    return null;
}

exports.login = async (req, res) => {
    try {
        const { USER_NAME: username, PASSWORD: password } = req.body;
        const supportKey = req.headers['supportkey'];

        if (!username || !password) {
            return res.send({
                "code": 400,
                "message": "Please enter both Username and Password.",
            });
        }

        // Query user by username only, then verify password with bcrypt
        const results1 = await db.executeQueryData(`SELECT * FROM user_master WHERE BINARY USER_NAME = ?`, [username], supportKey);

        if (results1.length === 1) {
            const user = results1[0];
            let isPasswordValid = false;

            if (isBcryptHash(user.PASSWORD)) {
                // Compare with bcrypt hash
                isPasswordValid = await bcrypt.compare(password, user.PASSWORD);
            } else {
                // Backward compatibility: match existing plain-text password
                if (user.PASSWORD === password) {
                    isPasswordValid = true;
                    // Automatically upgrade plain-text password to bcrypt hash in DB
                    try {
                        const hashedPassword = await bcrypt.hash(password, 10);
                        await db.executeQueryData(`UPDATE user_master SET PASSWORD = ? WHERE ID = ?`, [hashedPassword, user.ID], supportKey);
                        console.log(`[AUTH] Seamlessly upgraded password to bcrypt for user: ${username}`);
                    } catch (hashErr) {
                        console.error('[AUTH] Failed to upgrade password to bcrypt:', hashErr);
                    }
                }
            }

            if (!isPasswordValid) {
                return res.send({ "code": 404, "message": "Invalid Username or Password!" });
            }

            const current_dt = new Date().toISOString().slice(0, 19).replace('T', ' ');
            const query = `UPDATE user_master SET LAST_LOGIN_TIME = '${current_dt}' WHERE ID = ${user.ID}`;
            await db.executeQuery(query, '');

            const getDaysQ = `SELECT TIMESTAMPDIFF(DAY, '${user.PASSWORD_RESET_DATE}', '${current_dt}') AS DAYS`;
            const numDateR = await db.executeQuery(getDaysQ, '');
            const numDate = (numDateR.length > 0) ? (numDateR[0]['DAYS'] || 0) : 0;

            const send_data = {
                ID: user.ID,
                ROLE_ID: user.ROLE_ID,
                BRANCH_ID: user.BRANCH_ID,
                NAME: user.NAME,
                USER_NAME: user.USER_NAME,
                LAST_LOGIN_TIME: current_dt,
                PASSWORD_RESET_DATE: user.PASSWORD_RESET_DATE,
                DAYS_OF_RESET_PASS: numDate
            };

            res.send({ "code": 200, "data": send_data });
        } else if (results1.length > 1) {
            res.send({ "code": 400, "message": "Multiple user accounts found. Please contact administrator." });
        } else {
            res.send({ "code": 404, "message": "Invalid Username or Password!" });
        }
    } catch (error) {
        console.log(error);
        res.status(500).send({ "code": 500, "message": "Internal server error" });
    }
};

exports.getUser = async (req, res) => {
    try {
        let BRANCH_ID = req.body.BRANCH_ID;
        let ROLE_ID = req.body.ROLE_ID;
        let USER_ID = req.body.ID;

        let supportKey = req.headers['supportkey'];
        let query = ` select * from user_master where 1=1 `
        let params = [];

        if (BRANCH_ID) {
            query += ` AND BRANCH_ID = ? `
            params.push(BRANCH_ID);
        }
        if (ROLE_ID) {
            query += ` AND ROLE_ID = ?`
            params.push(ROLE_ID);
        }
        if (USER_ID) {
            query += ` AND ID = ?`
            params.push(USER_ID);
        }

        let result = await db.executeQueryData(query, params, supportKey);

        console.log(query, result);

        res.send({
            "message": "success",
            "code": 200,
            "data": result
        })
    }
    catch (error) {
        console.log(error);
        res.send({
            "message": "Failed to get user details",
            "code": 400
        })
    }

}

exports.getUserBranch = async (req, res) => {
    try {
        let supportKey = req.headers['supportkey'];
        let BRANCH_ID = req.body.BRANCH_ID;
        let query = `select * from branch_master where ID = ?`
        let result = await db.executeQueryData(query, [BRANCH_ID], supportKey);

        res.send({
            "message": "success",
            "code": 200,
            "data": result
        })
    }
    catch (error) {
        console.log(error)
        res.send({
            "message": "Failed to get user's branch",
            "code": 400
        })
    }

}

exports.getUserRole = async (req, res) => {

    try {
        let supportKey = req.headers['supportkey'];
        let ROLE_ID = req.body.ROLE_ID;

        let query = `select * from role_master where ID = ?`
        let result = await db.executeQueryData(query, [ROLE_ID], supportKey);

        res.send({
            "message": "success",
            "code": 200,
            "data": result
        })
    }
    catch (error) {
        console.log(error)
        res.send({
            "message": "Failed to get user's role",
            "code": 400
        })
    }

}

exports.resetPassword = async (req, res) => {
    try {
        let username = req.body.username;
        let oldpass = req.body.oldpass;
        let newpass = req.body.newpass;

        const current_dt = new Date().toISOString().slice(0, 19).replace('T', ' ');

        let selectQ = `SELECT * FROM user_master WHERE BINARY USER_NAME = ?`;

        let result = await db.executeQueryData(selectQ, [username], "");

        if (result.length > 0) {
            let user = result[0];
            let isOldPassValid = false;

            if (isBcryptHash(user.PASSWORD)) {
                isOldPassValid = await bcrypt.compare(oldpass, user.PASSWORD);
            } else {
                isOldPassValid = (user.PASSWORD === oldpass);
            }

            if (!isOldPassValid) {
                return res.send({
                    "code": 404,
                    "error": "Invalid old password"
                });
            }

            // Hash new password using bcrypt
            const hashedNewPassword = await bcrypt.hash(newpass, 10);

            let updatePassQ = `UPDATE user_master SET PASSWORD = ?, PASSWORD_RESET_DATE = ? WHERE ID = ?`;

            await db.executeQueryData(updatePassQ, [hashedNewPassword, current_dt, user.ID]);

            res.send({
                "code": 200,
                "message": "success"
            });
        }
        else {
            res.send({
                "code": 404,
                "error": "No user found"
            });
        }
    }
    catch (error) {
        console.log(error);
        res.send({
            "code": 400,
            "error": error
        });
    }
};

exports.getForgotPasswordStatus = (req, res) => {
    return res.send({
        code: 200,
        ENABLE_FORGOT_PASSWORD: isForgotPasswordEnabled(),
    });
};

exports.forgotPasswordSendOtp = async (req, res) => {
    try {
        if (!isForgotPasswordEnabled()) {
            return res.status(403).send({
                code: 403,
                message: 'Forgot Password feature is currently disabled.',
            });
        }

        const supportKey = req.headers['supportkey'];
        const identifier = String(req.body.identifier || req.body.USER_NAME || req.body.EMAIL || '').trim();
        if (!identifier) {
            return res.send({
                code: 400,
                message: 'Please enter your Username or registered Email.',
            });
        }

        const lookup = await findUserByIdentifier(identifier, supportKey);
        if (lookup.errorCode) {
            return res.send({
                code: lookup.errorCode,
                message: lookup.errorMessage,
            });
        }

        const { user, emailCol } = lookup;
        const userEmail = String(user[emailCol] || '').trim();
        if (!userEmail) {
            return res.send({
                code: 400,
                message: 'No email address is registered for this account. Please contact your administrator.',
            });
        }

        const existing = forgotPasswordStore.get(user.ID);
        if (existing && existing.resendAvailableAt > Date.now()) {
            const waitSeconds = Math.ceil((existing.resendAvailableAt - Date.now()) / 1000);
            return res.send({
                code: 429,
                message: `Please wait ${waitSeconds}s before requesting another OTP.`,
                retryAfterSeconds: waitSeconds,
            });
        }

        const otp = crypto.randomInt(100000, 1000000).toString();
        const now = Date.now();
        forgotPasswordStore.set(user.ID, {
            otpHash: hashSecretToken(`${user.ID}:${otp}`),
            expiresAt: now + OTP_EXPIRY_MS,
            resendAvailableAt: now + OTP_RESEND_COOLDOWN_MS,
            attempts: 0,
            resetTokenHash: null,
            resetTokenExpiresAt: 0,
        });

        await mailer.sendForgotPasswordOtpEmail({
            to: userEmail,
            recipientName: user.NAME,
            username: user.USER_NAME,
            otp,
            expiryMinutes: 10,
        });

        return res.send({
            code: 200,
            message: 'OTP sent successfully to your registered email address.',
            data: {
                USER_NAME: user.USER_NAME,
                MASKED_EMAIL: maskEmail(userEmail),
                EXPIRY_MINUTES: 10,
            },
        });
    } catch (error) {
        console.error('[FORGOT PASSWORD SEND OTP ERROR]', error);
        return res.status(500).send({
            code: 500,
            message: 'Failed to send password reset OTP email. Please try again later.',
        });
    }
};

exports.forgotPasswordVerifyOtp = async (req, res) => {
    try {
        if (!isForgotPasswordEnabled()) {
            return res.status(403).send({
                code: 403,
                message: 'Forgot Password feature is currently disabled.',
            });
        }

        const supportKey = req.headers['supportkey'];
        const identifier = String(req.body.identifier || req.body.USER_NAME || '').trim();
        const otp = String(req.body.OTP || req.body.otp || '').trim();

        if (!identifier || !otp) {
            return res.send({
                code: 400,
                message: 'Username and OTP are required.',
            });
        }

        const lookup = await findUserByIdentifier(identifier, supportKey);
        if (lookup.errorCode) {
            return res.send({
                code: lookup.errorCode,
                message: lookup.errorMessage,
            });
        }

        const { user } = lookup;
        const record = forgotPasswordStore.get(user.ID);
        if (!record || !record.otpHash) {
            return res.send({
                code: 400,
                message: 'No active OTP found. Please request a new OTP.',
            });
        }

        if (Date.now() > record.expiresAt) {
            forgotPasswordStore.delete(user.ID);
            return res.send({
                code: 400,
                message: 'OTP has expired. Please request a new OTP.',
            });
        }

        const providedHash = hashSecretToken(`${user.ID}:${otp}`);
        if (!timingSafeHexEqual(providedHash, record.otpHash)) {
            record.attempts += 1;
            if (record.attempts >= MAX_OTP_ATTEMPTS) {
                forgotPasswordStore.delete(user.ID);
                return res.send({
                    code: 400,
                    message: 'Too many invalid OTP attempts. Please request a new OTP.',
                });
            }
            return res.send({
                code: 400,
                message: 'Invalid OTP. Please check and try again.',
            });
        }

        const resetToken = crypto.randomBytes(32).toString('hex');
        record.otpHash = null;
        record.resetTokenHash = hashSecretToken(`${user.ID}:${resetToken}`);
        record.resetTokenExpiresAt = Date.now() + OTP_EXPIRY_MS;

        return res.send({
            code: 200,
            message: 'OTP verified successfully.',
            data: {
                USER_NAME: user.USER_NAME,
                RESET_TOKEN: resetToken,
            },
        });
    } catch (error) {
        console.error('[FORGOT PASSWORD VERIFY OTP ERROR]', error);
        return res.status(500).send({
            code: 500,
            message: 'Failed to verify OTP. Please try again.',
        });
    }
};

exports.forgotPasswordReset = async (req, res) => {
    try {
        if (!isForgotPasswordEnabled()) {
            return res.status(403).send({
                code: 403,
                message: 'Forgot Password feature is currently disabled.',
            });
        }

        const supportKey = req.headers['supportkey'];
        const username = String(req.body.USER_NAME || req.body.username || '').trim();
        const resetToken = String(req.body.RESET_TOKEN || req.body.resetToken || '').trim();
        const newpass = String(req.body.NEW_PASSWORD || req.body.newpass || '');

        if (!username || !resetToken || !newpass) {
            return res.send({
                code: 400,
                message: 'Username, reset token, and new password are required.',
            });
        }

        const users = await db.executeQueryData(
            `SELECT * FROM user_master WHERE BINARY USER_NAME = ?`,
            [username],
            supportKey
        );
        if (!users || users.length !== 1) {
            return res.send({
                code: 404,
                message: 'User account not found.',
            });
        }

        const user = users[0];
        const record = forgotPasswordStore.get(user.ID);
        if (!record || !record.resetTokenHash || Date.now() > record.resetTokenExpiresAt) {
            forgotPasswordStore.delete(user.ID);
            return res.send({
                code: 400,
                message: 'Reset session has expired. Please start the Forgot Password process again.',
            });
        }

        const providedTokenHash = hashSecretToken(`${user.ID}:${resetToken}`);
        if (!timingSafeHexEqual(providedTokenHash, record.resetTokenHash)) {
            return res.send({
                code: 400,
                message: 'Invalid reset token. Please verify OTP again.',
            });
        }

        const policyError = await validatePasswordPolicy(newpass);
        if (policyError) {
            return res.send({
                code: 400,
                message: policyError,
            });
        }

        const currentDt = new Date().toISOString().slice(0, 19).replace('T', ' ');
        const hashedNewPassword = await bcrypt.hash(newpass, 10);

        await db.executeQueryData(
            `UPDATE user_master SET PASSWORD = ?, PASSWORD_RESET_DATE = ? WHERE ID = ?`,
            [hashedNewPassword, currentDt, user.ID],
            supportKey
        );

        forgotPasswordStore.delete(user.ID);

        return res.send({
            code: 200,
            message: 'Password reset successfully.',
        });
    } catch (error) {
        console.error('[FORGOT PASSWORD RESET ERROR]', error);
        return res.status(500).send({
            code: 500,
            message: 'Failed to reset password. Please try again.',
        });
    }
};
