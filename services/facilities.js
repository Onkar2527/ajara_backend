const db = require('../utilities/dbModule');



let hasWhatsappColumn = null;

async function ensureWhatsappColumn(supportKey) {
    if (hasWhatsappColumn !== null) return hasWhatsappColumn;
    try {
        const cols = await db.executeQuery(
            `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'facilities' AND COLUMN_NAME = 'WHATSAPP_BANKING'`,
            supportKey
        );
        if (cols && cols.length > 0) {
            hasWhatsappColumn = true;
            return true;
        }
        await db.executeQuery(
            `ALTER TABLE facilities ADD COLUMN WHATSAPP_BANKING TINYINT(1) DEFAULT 0`,
            supportKey
        );
        hasWhatsappColumn = true;
        return true;
    } catch (e) {
        hasWhatsappColumn = false;
        return false;
    }
}

function reqData(req, includeWhatsapp = false)
{
    data = {
        APPLICANT_ID : req.body.APPLICANT_ID,
        CHEQUE_BOOK: req.body.CHEQUE_BOOK,
        PASS_BOOK: req.body.PASS_BOOK,
        STATEMENT_BY_EMAIL: req.body.STATEMENT_BY_EMAIL,
        SMS_ALERT: req.body.SMS_ALERT,
        ATM_CARD: req.body.ATM_CARD,
        CONSENT_NEW_PRODUCT: req.body.CONSENT_NEW_PRODUCT ? 1 : 0,
        ADDON_CARD: req.body.ADDON_CARD ? 1 : 0,
        APPLICANT1_NAME: req.body.APPLICANT1_NAME,
        APPLICANT2_NAME: req.body.APPLICANT2_NAME,
        APPLICANT3_NAME: req.body.APPLICANT3_NAME,
        APPLICANT4_NAME: req.body.APPLICANT4_NAME,
        UPI: req.body.UPI,
        MOBILE_BANKING: req.body.MOBILE_BANKING
    }

    if (includeWhatsapp) {
        data.WHATSAPP_BANKING = req.body.WHATSAPP_BANKING ? 1 : 0;
    }

    return data;
}

exports.get = async (req, res) => {
    const supportKey = req.headers['supportkey'];
    const q = `select * from facilities where APPLICANT_ID = ?`;
    try {
        const results = await db.executeQueryData(q, [req.body.APPLICANT_ID], supportKey);
        res.send({
            "code": 200,
            "message": "OK",
            "data": results
        });
    } catch (error) {
        console.log("error", error);
        res.status(400).send({
            "code": 400,
            "message": "Failed to get facilities details"
        });
    }
};

exports.create = async (req, res) => {
    const supportKey = req.headers['supportkey'];
    const includeWhatsapp = await ensureWhatsappColumn(supportKey);
    const data = reqData(req, includeWhatsapp);
    const q = `insert into facilities set ?`;

    try {
        await db.executeQueryData(q, data, supportKey);
        res.send({
            "code": 200,
            "message": "Facilities information saved successfully"
        });
    } catch (error) {
        console.log("error", error);
        res.status(400).send({
            "code": 400,
            "message": "Failed to save facilities information"
        });
    }
};

exports.update = async (req, res) => {
    const supportKey = req.headers['supportkey'];
    const includeWhatsapp = await ensureWhatsappColumn(supportKey);
    const data = reqData(req, includeWhatsapp);
    let setData = '';
    let recData = [];

    Object.keys(data).forEach(key => {
        setData += `${key} = ? ,`;
        recData.push(data[key]);
    });

    setData = setData.slice(0, -1);

    const q = `update facilities set ${setData} where ID = ?`;
    recData.push(req.body.ID);

    try {
        await db.executeQueryData(q, recData, supportKey);
        res.send({
            "code": 200,
            "message": "Facilities information updated successfully"
        });
    } catch (error) {
        console.log(error);
        res.status(400).send({
            "code": 400,
            "message": "Failed to update facilities."
        });
    }
};
