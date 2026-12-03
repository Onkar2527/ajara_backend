const mysql = require('mysql2/promise');
const config = require('./config').config
const axios = require('axios');
const db = require('../../utilities/dbModule');
const fs = require('fs/promises')
const schedule = require('node-schedule')
let connection

const mode = config.mode;

function connect() {
    let promise = new Promise(async (resolve, reject) => {
        try {
            const database = {
                user: config[mode].database_config.user,
                password: config[mode].database_config.password,
                database: config[mode].database_config.database_name,
                host: config[mode].database_config.host,
                port: config[mode].database_config.port,
                namedPlaceholders: true
            }
            connection = await mysql.createConnection(database);

            connection.on('error', (err) => {
                console.log('DB Connection Error:', err);
                if (err.code === 'PROTOCOL_CONNECTION_LOST' || err.code === 'ECONNRESET') {
                    connection = null;
                }
            });

            resolve(connection)
        } catch (error) {
            // console.log(error);
            reject(error);
        }

    })

    return promise;
}

async function ensureConnection() {
    if (!connection || (connection.connection && (connection.connection._closing || connection.connection._fatal))) {
        connection = null;
        await connect();
    }
    return connection;
}


let proxy = {
    host: '127.0.0.1',
    port: 8080
}


async function getJWTToken() {

    await ensureConnection();

    let maxID

    const table = `jwt_token`;

    let get_max_id = `SELECT ID FROM ${table} ORDER BY ID DESC LIMIT 0, 1`;

    let token = ``

    let promise = new Promise(async (resolve, reject) => {
        try {
            let [max_query_result, max_query_fields] = await connection.execute(get_max_id);

            if (max_query_result.length > 0) {
                // console.log(max_query_result);
                maxID = max_query_result[0].ID;
                let get_query = `select TOKEN from ${table} where ID = ${maxID} AND IS_EXPIRED = 0;`
                let [get_token_result, get_token_fields] = await connection.execute(get_query);

                if (get_token_result.length > 0) {
                    token = get_token_result[0].TOKEN;
                    resolve(token);
                } else {
                    token = await generateToken()
                    resolve(token);
                }
            } else {
                token = await generateToken()
                resolve(token);
            }
        } catch (error) {
            // console.log(error);
            reject(error);
        }
    });

    return promise;
}


async function generateToken() {
    const table = `jwt_token`;

    await ensureConnection();

    setData = {
        CREATED_DATE: '22/10/2023',
        TOKEN: '',
        IS_EXPIRED: 0
    }

    let tokenurl = `${config[mode].api.host}:${config[mode].api.port}${config[mode].api.routes[0].url}`

    let promise = new Promise(async (resolve, reject) => {
        try {


            let configuration = {
                headers: { "userName": 'DemoUser', "bankName": "List Software Pvt. Ltd", "branchName": "Sangli", "callerSystem": "sys106" }
            }
            if (config[mode].api.isproxy) {
                configuration.proxy = proxy;
            }
            let token_result = await getRequest(tokenurl, configuration);

            let token = token_result.token;

            setData.TOKEN = token;
            console.log("real token", token, setData)

            let insert_query = `insert into ${table} set CREATED_DATE = '${setData.CREATED_DATE}', TOKEN = '${setData.TOKEN}' ,IS_EXPIRED = '${setData.IS_EXPIRED}'`;

            await connection.execute(insert_query,);

            resolve(token);

        } catch (error) {
            // console.log(error)
            reject(error);
        }
    });

    return promise;
}


function getRequest(url, config) {

    let promise = new Promise(async (resolve, reject) => {
        try {
            let result = await axios.get(url, config);
            // // console.log("result",result)
            resolve(result.data);
        } catch (error) {
            // console.log(error);
            reject(error);
        }
    });

    return promise;
}


async function cacheMasters() {


    await ensureConnection();

    let masters_table = `masters_list`;

    let getmasterQ = `select * from ${masters_table} where IS_ACTIVE = 1`;

    let [masters_data, masters_fields] = await connection.execute(getmasterQ);

    console.log("Masters Data", masters_data);

    for (let table of masters_data) { // console
        let checkQ = `SHOW TABLES LIKE '${table.NAME}'`;

        let [checkR, checkF] = await connection.execute(checkQ);

        console.log('table name : ', table.NAME, 'result : ', checkR);

        if (checkR.length > 0) {
            let dropQ = `DROP TABLE ${table.NAME}`
            await connection.execute(dropQ);
        }


        let masterUrl = `${config[mode].api.host}:${config[mode].api.port}${config[mode].api.routes[1].url}${table.ID}`

        let bearerKey = await getJWTToken();
        let configuration = {
            headers: { "Authorization": `Bearer ${bearerKey}`, "UserName": 'PoojaS', "BankName": "LIST Software Pvt. Ltd", "BranchName": "Sangli", "CallerSystem": "sys106" }
        }
        if (config[mode].api.isproxy) {
            configuration.proxy = proxy;
        }
        let masterResult = await getRequest(masterUrl, configuration);

        console.log("masterResult", masterResult);

        for (let result of masterResult) {
            // let checkQ2 = `SHOW TABLES LIKE '${table.NAME}'`;

            let [checkR2, checkF2] = await connection.execute(checkQ);

            if (checkR2.length == 0) {
                let createTableQ = `CREATE TABLE ${table.NAME}(ID INT UNSIGNED NOT NULL AUTO_INCREMENT, ${returnUniqueKey(masterResult)} PRIMARY KEY (\`ID\`))`;
                console.log('table name : ', table.NAME, 'result : ', checkR2);

                let createTableR = await connection.execute(createTableQ);

                console.log("query", createTableQ, "result", createTableR);
            }

            let insertQ = `INSERT INTO ${table.NAME} set ${returnInsertQ(result)}`
            let insertR = await connection.execute(insertQ);

            console.log("query", insertQ, "result", insertR);
        }

    }

}

exports.syncMasters = () => {
    try {
        const rule = new schedule.RecurrenceRule();
        rule.hour = 0;
        rule.minute = 10;
        rule.tz = 'Asia/Calcutta';

        console.log("inside synce")
        // const job = schedule.scheduleJob(rule, cacheMasters);
        var job = schedule.scheduleJob(" 1 1 23 * * 0", cacheMasters);
        console.log("job", job)
    } catch (error) {
        console.log(error);

    }
}

//generateToken();




function returnUniqueKey(arr) {
    let res = ''
    if (arr.length != 0) {
        let keys = Object.keys(arr[0]);

        for (let key of keys) {
            res += `${key} TEXT,`
        }

    }

    return res
}

function returnInsertQ(obj) {
    let q = ''
    let sep = '\"'
    for (let key of Object.keys(obj)) {
        if (typeof obj[key] == 'string') {
            if (obj[key].includes('\"')) {
                sep = '\''
            } else {
                sep = '\"'
            }
        }
        q += `${key} = ${sep}${obj[key]}${sep},`
    }

    q = q.slice(0, -1);

    console.log("insert q", q)

    return q;

}






exports.onBoardCustomer = async (req, res) => {

    try {
        let applicant_id = req.body.APPLICANT_ID;

        await ensureConnection();

        let basicT = `basic_details`
        let personalT = `applicants_personal_details`
        let depositT = `term_deposite`
        let serviceT = `facilities`
        let documentT = `applicant_documents`
        let financeT = `financial_information`
        let nomineeT = `nominee_details`

        let basicQ = `select * from ${basicT} where ID = ${applicant_id};`;
        let personalQ = `select * from ${personalT} where APPLICANT_ID = ${applicant_id} AND APPLICANT_NO = 1;`;
        let depositQ = `select * from ${depositT} where APPLICANT_ID = ${applicant_id};`;
        let documentQ = `select * from ${documentT} where APPLICANT_ID = ${applicant_id} AND APPLICANT_NO = 1;`;
        let serviceQ = `select * from ${serviceT} where APPLICANT_ID = ${applicant_id};`;
        let financeQ = `select * from ${financeT} where APPLICANT_ID = ${applicant_id} AND APPLICANT_NO = 1;`
        let nomineeQ = `select * from ${nomineeT} where APPLICANT_ID = ${applicant_id};`

        let guardianQ = `select * from ${personalT} where APPLICANT_ID = ${applicant_id} AND APPLICANT_NO = 2;`;
        let guardianFinanceQ = `select * from ${financeT} where APPLICANT_ID = ${applicant_id} AND APPLICANT_NO = 2;`;
        let guardianDocumentQ = `select * from ${documentT} where APPLICANT_ID = ${applicant_id} AND APPLICANT_NO = 2;`;


        let basicR = (await db.executeQuery(basicQ, ''))[0];
        let personalR = (await db.executeQuery(personalQ, ''))[0];
        let depositR = (await db.executeQuery(depositQ, ''))[0];
        let serviceR = (await db.executeQuery(serviceQ, ''))[0];
        let financeR = (await db.executeQuery(financeQ, ''))[0];
        let documentR = await db.executeQuery(documentQ, '');
        let nomineeR = await db.executeQuery(nomineeQ, ''); // Changed on 2026-04-16 to fetch multiple nominees

        let guardianResults = await db.executeQuery(guardianQ, '');
        let guardianFinanceR = (await db.executeQuery(guardianFinanceQ, ''))[0];
        let guardianDocumentR = await db.executeQuery(guardianDocumentQ, '');

        if (basicR) {
            if (typeof basicR.APPLICANTS_DATA === 'string') {
                try {
                    basicR.APPLICANTS_DATA = JSON.parse(basicR.APPLICANTS_DATA);
                } catch (e) {
                    console.error("Error parsing APPLICANTS_DATA:", e);
                    basicR.APPLICANTS_DATA = [];
                }
            }
            if (typeof basicR.APPLICANT_DATA === 'string') {
                try {
                    basicR.APPLICANT_DATA = JSON.parse(basicR.APPLICANT_DATA);
                } catch (e) {
                    console.error("Error parsing APPLICANT_DATA:", e);
                    basicR.APPLICANT_DATA = [];
                }
            }
        }

        let guardianR = (guardianResults && guardianResults.length > 0) ? guardianResults[0] : null;

        console.log("basicR", basicR);
        console.log("personalR", personalR);
        console.log("depositR", depositR);
        console.log("documentR", documentR);
        console.log("nomineeR", nomineeR);
        console.log("guardianR", guardianR);
        console.log("guardianFinanceR", guardianFinanceR);
        console.log("guardianDocumentR", guardianDocumentR);

        // guardianR["APPLICANTS_DATA"] = basicR['APPLICANTS_DATA'].find((val) => val.APPLICANT_NO == guardianR["APPLICANT_NO"]);


        if (!basicR || !personalR || !depositR) {
            console.error("Missing required records for applicant_id:", applicant_id, { basicR: !!basicR, personalR: !!personalR, depositR: !!depositR });
            return res.send({
                "code": 400,
                "message": "Failed: Required applicant or deposit record missing."
            });
        }

        if (guardianR && basicR) {
            const applicantsData = basicR.APPLICANTS_DATA || basicR.APPLICANT_DATA || [];
            guardianR.APPLICANTS_DATA =
                (Array.isArray(applicantsData) ? applicantsData.find(v => v.APPLICANT_NO == guardianR.APPLICANT_NO) : null) || null;
        }

        // Robust logic for minor and joint account flags
        let isMinorAccount = (
            (basicR && (
                basicR.IS_MINOR == 1 ||
                basicR.IS_MINOR == '1' ||
                basicR.CUSTOMER_TYPE_1 == 'MNR' ||
                basicR.CUSTOMER_TYPE_1 == 'MINOR' ||
                (basicR.AGE_1 !== undefined && basicR.AGE_1 !== null && basicR.AGE_1 !== '' && parseInt(basicR.AGE_1) < 18) ||
                (basicR.GUARDIAN_NAME && basicR.GUARDIAN_NAME !== '') ||
                (basicR.RELATION_WITH_MINOR && basicR.RELATION_WITH_MINOR !== '')
            )) ||
            (personalR && (
                personalR.IS_MINOR == 1 ||
                personalR.IS_MINOR == '1' ||
                (personalR.AGE !== undefined && personalR.AGE !== null && personalR.AGE !== '' && parseInt(personalR.AGE) < 18)
            ))
        );

        let branchCode = await getBranchFromCBS(basicR.CREATED_BRANCH_ID);
        let makerUserName = await getUserNameByID(basicR.MAKER_USER_ID);
        let verifierUserName = await getUserNameByID(basicR.VERIFIER_USER_ID);

        let account_opening_data = {
            "custobj": {
                "reg_mobileno": isMinorAccount ? (guardianR.MOBILE_NUMBER || "") : (personalR.MOBILE_NUMBER || ""),
                "reg_emailid": personalR.EMAIL_ID || "",
                "introbranch": await getBranchFromCBS(basicR.CREATED_BRANCH_ID),
                "typeofcustomer": 1,
                "annualincome": (financeR && financeR.INCOME !== undefined && financeR.INCOME !== null) ? financeR.INCOME.toString() : "0",
                "smssubscription": (serviceR && serviceR.SMS_ALERT) ? "Y" : "N",
                "middlename": personalR.MIDDLE_NAME || "",
                "firstname": personalR.FIRST_NAME || "",
                "lastname": personalR.LAST_NAME || "",
                "createdfor": "A",
                "minor": isMinorAccount ? "Y" : "N",
                "birthdate": convertDate(personalR.DATE_OF_BIRTH),
                "gender": personalR.GENDER,
                "occupationid": Number(personalR.PROFESSION || 0),
                "title": basicR.CUSTOMER_TYPE_1 || "",
                "idtproofid": Number(personalR.ID_PROOF || 0),
                "idtproofidno": personalR.ID_PROOF_NUMBER || "",
                "proofdetailsid": Number(personalR.PERMANENT_ADDRESS_PROOF || 0),
                "addproofidno": personalR.PERMANENT_ADDRESS_PROOF_NUMBER || "",
                "riskcat": Number(personalR.RISK_CATEGORY || 0),
                "panno": personalR.PAN_NO || "",
                "fatherspouse": personalR.FATHER_OR_SPOUSE || "F",
                "bankcode": 1,
                "brncode": await getBranchFromCBS(basicR.CREATED_BRANCH_ID),
                "entrystatus": "F",
                "entryuser": await getUserNameByID(basicR.MAKER_USER_ID),
                "verifiedby": await getUserNameByID(basicR.CHACKER_USER_ID),
                "authuser": await getUserNameByID(basicR.VERIFIER_USER_ID),

                "religion": Number(personalR.RELIGION || 0),
                "caste": Number(personalR.CASTE || 0),

                "fatherlnm": personalR.F_OR_H_LAST_NAME || "",
                "fatherfnm": personalR.F_OR_H_FIRST_NAME || "",
                "fathermnm": personalR.F_OR_H_MIDDLE_NAME || "",

                "motherlname": personalR.MOTHERS_LAST_NAME || "",
                "motherfname": personalR.MOTHERS_NAME || "",
                "mothermname": personalR.MOTHERS_MIDDLE_NAME || "",

                "fathertitle": personalR.FATHER_TITLE || "",

                "mothertitle": personalR.MOTHER_TITLE || "",
                "issuiddocplace": basicR.DOCUMENTS_ISSUE_PLACE || "",
                "iddocissuauth": basicR.DOCUMENTS_AUTHORITY || "",
                "maritalstatus": personalR.MARITAL_STATUS || "M",
                "caste_code": Number(personalR.CASTE || 0),
                "guardianid": (isMinorAccount && guardianR && guardianR["APPLICANTS_DATA"] && guardianR["APPLICANTS_DATA"].IS_OLD_CUSTOMER) ? guardianR["APPLICANTS_DATA"].CUSTOMER_ID : null,
                "specialcat": Number(personalR.SPECIAL_CATEGORY || 0)
            },
            "custgurobj": (!isMinorAccount || !guardianR || !guardianR["APPLICANTS_DATA"] || guardianR["APPLICANTS_DATA"].IS_OLD_CUSTOMER == true) ? null : {
                "reg_mobileno": isMinorAccount ? (guardianR.MOBILE_NUMBER || "") : Number(guardianR ? guardianR.MOBILE_NUMBER || 0 : ""),
                "reg_emailid": guardianR.EMAIL_ID || "",
                "introbranch": await getBranchFromCBS(basicR.CREATED_BRANCH_ID),
                "typeofcustomer": 1,
                "annualincome": (guardianFinanceR && guardianFinanceR.INCOME !== undefined && guardianFinanceR.INCOME !== null) ? guardianFinanceR.INCOME.toString() : "0",
                "smssubscription": (serviceR && serviceR.SMS_ALERT) ? "Y" : "N",
                "middlename": guardianR.MIDDLE_NAME,
                "firstname": guardianR.FIRST_NAME,
                "lastname": guardianR.LAST_NAME,
                "createdfor": "A",
                "minor": guardianR.IS_MINOR == 1 ? "Y" : "N", // Fixed on 2026-04-07
                "birthdate": convertDate(guardianR.DATE_OF_BIRTH),
                "gender": guardianR.GENDER,
                "occupationid": Number(guardianR.PROFESSION),
                "title": basicR.CUSTOMER_TYPE_1,
                "idtproofid": Number(guardianR.ID_PROOF),
                "idtproofidno": guardianR.ID_PROOF_NUMBER,
                "proofdetailsid": Number(guardianR.PERMANENT_ADDRESS_PROOF),
                "addproofidno": guardianR.PERMANENT_ADDRESS_PROOF_NUMBER,
                "riskcat": Number(guardianR.RISK_CATEGORY),
                "specialcat": Number(guardianR.SPECIAL_CATEGORY),
                "panno": guardianR.PAN_NO, //"GTFDT8976M",
                "fatherspouse": guardianR.FATHER_OR_SPOUSE,
                "bankcode": 1,
                "brncode": await getBranchFromCBS(basicR.CREATED_BRANCH_ID),
                "entrystatus": "F",
                "entryuser": await getUserNameByID(basicR.MAKER_USER_ID),
                "verifiedby": await getUserNameByID(basicR.CHACKER_USER_ID),
                "authuser": await getUserNameByID(basicR.VERIFIER_USER_ID),

                "religion": Number(guardianR.RELIGION),
                "caste": Number(guardianR.CASTE),

                "fatherlnm": guardianR.F_OR_H_LAST_NAME,
                "fatherfnm": guardianR.F_OR_H_FIRST_NAME,
                "fathermnm": guardianR.F_OR_H_MIDDLE_NAME,

                "motherlname": guardianR.MOTHERS_LAST_NAME,
                "motherfname": guardianR.MOTHERS_NAME,
                "mothermname": guardianR.MOTHERS_MIDDLE_NAME,

                "fathertitle": guardianR.FATHER_TITLE,
                "mothertitle": guardianR.MOTHER_TITLE,
                "issuiddocplace": basicR.DOCUMENTS_ISSUE_PLACE,
                "iddocissuauth": basicR.DOCUMENTS_AUTHORITY,
                "maritalstatus": guardianR.MARITAL_STATUS, //married = 'M', single = 'U',Divorced:'D'
                "caste_code": Number(guardianR.CASTE)
            },
            "acopn_hdr_obj": null,
            "acopn_tlr_obj": null,
            "addobj_P": await buildAddress(personalR, basicR, {
                prefix: "PERMANENT",
                addresstype: "P",
                pincode: personalR.PERMANENT_PINCODE || "",
                includeEmail: true,
                includeEntryStatus: true
            }),
            "addobj_C": await buildAddress(personalR, basicR, {
                prefix: "CURRENT",
                addresstype: "C",
                pincode: personalR.CURRENT_PINCODE || personalR.PERMANENT_PINCODE || ""
            }),

            "addobj_O": await buildAddress(personalR, basicR, {
                prefix: "OFFICE",
                addresstype: "O",
                pincode: personalR.OFFICE_PINCODE || personalR.PERMANENT_PINCODE || ""
            }),
            "addobjgur_P": (!isMinorAccount || !guardianR || !guardianR["APPLICANTS_DATA"] || guardianR["APPLICANTS_DATA"].IS_OLD_CUSTOMER == true) ? null : await buildAddress(guardianR, basicR, {
                prefix: "PERMANENT",
                addresstype: "P",
                pincode: isMinorAccount ? (guardianR.PERMANENT_PINCODE) : Number(guardianR.PERMANENT_PINCODE),
                includeEmail: true,
                includeEntryStatus: true
            }),
            "addobjgur_C": (!isMinorAccount || !guardianR || !guardianR["APPLICANTS_DATA"] || guardianR["APPLICANTS_DATA"].IS_OLD_CUSTOMER == true) ? null : await buildAddress(guardianR, basicR, {
                prefix: "CURRENT",
                addresstype: "C",
                pincode: isMinorAccount ? (guardianR.CURRENT_PINCODE || guardianR.PERMANENT_PINCODE) : Number(guardianR.CURRENT_PINCODE || guardianR.PERMANENT_PINCODE)
            }),

            "addobjgur_O": (!isMinorAccount || !guardianR || !guardianR["APPLICANTS_DATA"] || guardianR["APPLICANTS_DATA"].IS_OLD_CUSTOMER == true) ? null : await buildAddress(guardianR, basicR, {
                prefix: "OFFICE",
                addresstype: "O",
                pincode: isMinorAccount ? (guardianR.OFFICE_PINCODE || guardianR.PERMANENT_PINCODE) : Number(guardianR.OFFICE_PINCODE || guardianR.PERMANENT_PINCODE)
            }),
            "kyccomobj": {
                "kcc_status": "F",
                "entryuser": await getUserNameByID(basicR.MAKER_USER_ID),
                "verifiedby": await getUserNameByID(basicR.CHACKER_USER_ID),
                "bankcode": 1,
                "brncode": await getBranchFromCBS(basicR.CREATED_BRANCH_ID)
            },
            "kyccompdtlrobj": {
                "kcd_addproff": Number(personalR.PERMANENT_ADDRESS_PROOF),
                "kcd_addidno": personalR.PERMANENT_ADDRESS_PROOF_NUMBER,
                "kcd_idproof": Number(personalR.ID_PROOF),
                "kcd_ididno": personalR.ID_PROOF_NUMBER,
                "bankcode": 1,
                "brncode": await getBranchFromCBS(basicR.CREATED_BRANCH_ID)
            },
            "kyccomgurobj": (!isMinorAccount || !guardianR || !guardianR["APPLICANTS_DATA"] || guardianR["APPLICANTS_DATA"].IS_OLD_CUSTOMER == true) ? null : { // Updated to use robust 
                "kcc_status": "F",
                "entryuser": await getUserNameByID(basicR.MAKER_USER_ID),
                "verifiedby": await getUserNameByID(basicR.CHACKER_USER_ID),
                "bankcode": 1,
                "brncode": await getBranchFromCBS(basicR.CREATED_BRANCH_ID)
            },
            "kyccompdtlrgurobj": (!isMinorAccount || !guardianR || !guardianR["APPLICANTS_DATA"] || guardianR["APPLICANTS_DATA"].IS_OLD_CUSTOMER == true) ? null : { // Updated to use robust 
                "kcd_addproff": Number(guardianR.PERMANENT_ADDRESS_PROOF),
                "kcd_addidno": guardianR.PERMANENT_ADDRESS_PROOF_NUMBER,
                "kcd_idproof": Number(guardianR.ID_PROOF),
                "kcd_ididno": guardianR.ID_PROOF_NUMBER,
                "bankcode": 1,
                "brncode": await getBranchFromCBS(basicR.CREATED_BRANCH_ID)
            },
            ...await getCurrent(basicR, serviceR, depositR),

            ...await getJoin(basicR, serviceR, depositR),

            "acmst_obj": {
                "checkbookfacility": serviceR.CHEQUE_BOOK ? "Y" : "N",
                "schemecode": Number(depositR.SCHEME_CODE),
                "minbalctg": Number(depositR.MINIMUM_BALANCE_CATEGORY),
                "acctitle": `${personalR.LAST_NAME} ${personalR.FIRST_NAME} ${personalR.MIDDLE_NAME}`,

                "jointacc": "N",

                "constitution": Number(personalR.CONSTITUTION),

                "operinstructions": Number(depositR.ACCOUNT_OPERATION),

                "paymentinstructions": Number(depositR.PAYMENT_INSTRUCTION),

                "entrystatus": "F",
                "smssubscrbd": serviceR.SMS_ALERT ? "Y" : "N",
                "entryuser": await getUserNameByID(basicR.MAKER_USER_ID),
                "verifiedby": await getUserNameByID(basicR.CHACKER_USER_ID),
                "authuser": await getUserNameByID(basicR.VERIFIER_USER_ID),

                // "changeno": 1,

                "bankcode": 1,

                "brncode": await getBranchFromCBS(basicR.CREATED_BRANCH_ID),

                "acctobeopn_atbrncd": await getBranchFromCBS(basicR.CREATED_BRANCH_ID),
                "accopened_atbrn": await getBranchFromCBS(basicR.CREATED_BRANCH_ID),

                "accopendt": "31-12-2026",//generateNewDate(),

                "opnormdf": "A",
                "accspecctg": (personalR.SPECIAL_CATEGORY),
                "nominee_type": nomineeR.NOMINATION_TYPE == "Simultaneous" ? "ST" : "SC",
            },
            "accdtl_obj": {
                "schemecode": Number(depositR.SCHEME_CODE),

                "minbalancecat": Number(depositR.MINIMUM_BALANCE_CATEGORY),

                // "serialno": 1,
                "changeno": 1,
                "bankcode": 1,

                "checkbookfacility": serviceR.CHEQUE_BOOK ? "Y" : "N",

                "brncode": await getBranchFromCBS(basicR.CREATED_BRANCH_ID),
                "acctobeopn_atbrncd": await getBranchFromCBS(basicR.CREATED_BRANCH_ID),
                "accopened_atbrn": await getBranchFromCBS(basicR.CREATED_BRANCH_ID)
            },
            "docdtl_obj": {
                "schemecode": Number(depositR.SCHEME_CODE),

                "minbalancecat": Number(depositR.MINIMUM_BALANCE_CATEGORY),

                "docid": 1,

                "changeno": 1,

                "bankcode": 1,

                "brncode": await getBranchFromCBS(basicR.CREATED_BRANCH_ID),
                "acctobeopn_atbrncd": await getBranchFromCBS(basicR.CREATED_BRANCH_ID),
                "accopened_atbrn": await getBranchFromCBS(basicR.CREATED_BRANCH_ID)
            },
            "acnomobj": (nomineeR && nomineeR.length > 0) ? nomineeR.map((nominee, index) => ({ // Updated on 2026-04-16 to support multiple nominees
                "and_nominame": nominee.NOMINEE_NAME,
                "and_nominaddrs": nominee.NOMINEE_ADDRESS,
                "and_relation": Relation(nominee.RELATION),
                "and_dtofnom": generateNewDate(false),
                "and_dtofbirth": convertDate(nominee.DOB),
                "seq_no": index + 1,
                "and_cancel": "N",
                "and_percentage": nominee.SHARE_PERCENTAGE == 0 ? 100 : nominee.SHARE_PERCENTAGE,
                "and_acopn_brncd": branchCode,
                "and_acopened_atbrn": branchCode,
                "brncode": branchCode,
                "bankcode": 1,
                "and_minority": (nominee.IS_MINOR == 1 || nominee.IS_MINOR === true || nominee.IS_MINOR === 'Y' || nominee.IS_MINOR === 'true') ? 'Y' : 'N',
                "guardian_name": (nominee.APONITED_NAME),
                "and_entby": makerUserName,
                "and_authby": verifierUserName,
                "and_authdt": generateNewDate(false),
                "and_entdt": generateNewDate(false)
            })) : null,
            "disb_OBJ": (personalR && (personalR.IS_DISABLED == 1 || personalR.IS_DISABLED == '1' || personalR.IS_DISABLED === true)) ? {
                "imp_difstatus": 1,
                "imp_typofimp": personalR.TYPE_OF_DISABILITY || null,
                "imp_percentg": personalR.DISABILITY_PERCENTAGE ? Number(personalR.DISABILITY_PERCENTAGE) : null,
                "imp_udidnumbr": personalR.UDID_NO || null,
                "imp_entuser": await getUserNameByID(basicR.MAKER_USER_ID),
                "imp_entrydt": generateNewDate(),
                "imp_status": "A",
                "imp_authuser": await getUserNameByID(basicR.VERIFIER_USER_ID),
                "imp_authydt": generateNewDate()
            } : null,
            "impairmentplobj_gur": (!isMinorAccount || (guardianR && guardianR["APPLICANTS_DATA"] && guardianR["APPLICANTS_DATA"].IS_OLD_CUSTOMER == true) || !(guardianR && (guardianR.IS_DISABLED == 1 || guardianR.IS_DISABLED == '1' || guardianR.IS_DISABLED === true))) ? null : {
                "imp_difstatus": 1,
                "imp_typofimp": guardianR.TYPE_OF_DISABILITY || null,
                "imp_percentg": guardianR.DISABILITY_PERCENTAGE ? Number(guardianR.DISABILITY_PERCENTAGE) : null,
                "imp_udidnumbr": guardianR.UDID_NO || null,
                "imp_entuser": await getUserNameByID(basicR.MAKER_USER_ID),
                "imp_entrydt": generateNewDate(),
                "imp_status": "A",
                "imp_authuser": await getUserNameByID(basicR.VERIFIER_USER_ID),
                "imp_authydt": generateNewDate()
            },
            "m_kcd_iddocimage": await getDocument('Applicant ID Proof', documentR),
            "m_kcd_adddocimage": await getDocument('Applicant Address Proof', documentR),
            "m_kcd_photo": await getDocument('Applicant Photo', documentR),
            "m_kcd_sign": await getDocument('Signature', documentR),
            "m_kcd_photo_gur": (!isMinorAccount || !guardianR || !guardianR["APPLICANTS_DATA"] || guardianR["APPLICANTS_DATA"].IS_OLD_CUSTOMER == true) ? null : await getDocument('Applicant Photo', guardianDocumentR), // Updated to use robust isMinorAccount variable
            "m_kcd_iddocimage_gur": (!isMinorAccount || !guardianR || !guardianR["APPLICANTS_DATA"] || guardianR["APPLICANTS_DATA"].IS_OLD_CUSTOMER == true) ? null : await getDocument('Applicant ID Proof', guardianDocumentR), // Updated to use robust isMinorAccount variable
            "m_kcd_adddocimage_gur": (!isMinorAccount || !guardianR || !guardianR["APPLICANTS_DATA"] || guardianR["APPLICANTS_DATA"].IS_OLD_CUSTOMER == true) ? null : await getDocument('Applicant Address Proof', guardianDocumentR), // Updated to use robust isMinorAccount variable
            "m_kcd_sign_gur": (!isMinorAccount || !guardianR || !guardianR["APPLICANTS_DATA"] || guardianR["APPLICANTS_DATA"].IS_OLD_CUSTOMER == true) ? null : await getDocument('Signature', guardianDocumentR) // Updated to use robust isMinorAccount variable
        }

        let posturl = `${config[mode].api.host}:${config[mode].api.port}${config[mode].api.routes[3].url}`

        let bearerKey = await getJWTToken();

        if (basicR.IS_OLD_CUSTOMER_1) {
            account_opening_data.custobj.customerid = basicR.CUSTOMER_ID_1;
        }
        if (personalR.AADHAAR_NUMBER) {
            account_opening_data.custobj.custuin = personalR.AADHAAR_NUMBER;
        }
        // Logic already computed above

        if (isMinorAccount) {
            account_opening_data.custobj.minor = 'Y';
            account_opening_data.acmst_obj.jointacc = 'N';
        } else {
            account_opening_data.custobj.minor = 'N';
            if (basicR.NO_OF_APPLICANT > 1 || account_opening_data.custobj_join != null || account_opening_data.custobj_const != null) {
                account_opening_data.acmst_obj.jointacc = 'Y';
            } else {
                account_opening_data.acmst_obj.jointacc = 'N';
            }
        }

        let testMode = req.body.TEST_MODE === true || req.body.TEST_MODE === 'true' || req.body.TEST_MODE === 1 || req.body.TEST_MODE === '1';

        if (testMode) {
            console.log("Test Mode active. Returning constructed account_opening_data payload without calling CBS API.");
            return res.send({
                "code": 200,
                "test_mode": true,
                "message": "Test Mode: Payload generated successfully without creating CBS account.",
                "data": account_opening_data
            });
        }

        let configuration = {
            headers: { "Authorization": `Bearer ${bearerKey}`, "userName": 'PoojaS', "bankName": "LIST Software Pvt. Ltd", "branchName": "Sangli", "callerSystem": "System5" }
        }
        if (config[mode].api.isproxy) {
            configuration.proxy = proxy;
        }

        let accountCreatedData = await axios.post(posturl, account_opening_data, configuration)

        //  "Customer Code": "1002022302, Guardian Id-1002022301",


        const customerCodeStr = accountCreatedData.data['Customer Code'] || "";
        // Extract all numeric customer IDs from the Customer Code response (robust against space/labels/hyphens)
        const extractedCustomerIds = (customerCodeStr.match(/\d+/g) || []).map(id => id.trim());

        const customer_id_1 = extractedCustomerIds[0] || basicR.CUSTOMER_ID_1 || "";
        const customer_id_2 = extractedCustomerIds[1] || basicR.CUSTOMER_ID_2 || null;
        const customer_id_3 = extractedCustomerIds[2] || basicR.CUSTOMER_ID_3 || null;
        const customer_id_4 = extractedCustomerIds[3] || basicR.CUSTOMER_ID_4 || null;

        // Update the JSON array of applicants data
        const APPLICANTS_DATA = basicR.APPLICANTS_DATA || basicR.APPLICANT_DATA || [];
        if (Array.isArray(APPLICANTS_DATA)) {
            for (let i = 0; i < APPLICANTS_DATA.length; i++) {
                if (extractedCustomerIds[i]) {
                    APPLICANTS_DATA[i].CUSTOMER_ID = extractedCustomerIds[i];
                }
            }
        }

        // Build dynamically updated query
        let updateParts = [
            `ACCOUNT_NUMBER = "${accountCreatedData.data['Account number']}"`,
            `CUSTOMER_ID_1 = "${customer_id_1}"`
        ];

        if (customer_id_2 !== null) {
            updateParts.push(`CUSTOMER_ID_2 = "${customer_id_2}"`);
        } else {
            updateParts.push(`CUSTOMER_ID_2 = NULL`);
        }
        if (customer_id_3 !== null) {
            updateParts.push(`CUSTOMER_ID_3 = "${customer_id_3}"`);
        } else {
            updateParts.push(`CUSTOMER_ID_3 = NULL`);
        }
        if (customer_id_4 !== null) {
            updateParts.push(`CUSTOMER_ID_4 = "${customer_id_4}"`);
        } else {
            updateParts.push(`CUSTOMER_ID_4 = NULL`);
        }

        updateParts.push(`APPLICANTS_DATA = '${JSON.stringify(APPLICANTS_DATA)}'`);

        let basicInsertQ = `update basic_details set ${updateParts.join(", ")} where ID = ${applicant_id}`;

        let basicInsertR = await db.executeQuery(basicInsertQ, '');
        console.log("Query : ", basicInsertQ, "result ", basicInsertR);
        console.log("created", accountCreatedData.data);

        res.send({
            "code": 200,
            "data": account_opening_data,
            "success_data": accountCreatedData.data
        })

    } catch (error) {
        console.error("onBoardCustomer error:", error);
        let errorMsg = "Failed to onboard customer in CBS";
        let cbsError = null;

        if (error.response && error.response.data) {
            cbsError = error.response.data;
            if (typeof cbsError === 'string') {
                errorMsg = cbsError;
            } else if (typeof cbsError === 'object') {
                errorMsg = cbsError.message || cbsError.error || cbsError.data || JSON.stringify(cbsError);
            }
        } else if (error.message) {
            errorMsg = error.message;
        }

        console.error("onBoardCustomer extracted CBS error message:", errorMsg);

        res.send({
            "code": 400,
            "message": errorMsg,
            "error": errorMsg,
            "cbs_error": cbsError || errorMsg
        })
    }

}



async function getJoin(basic_details, serviceDetails, depositeDetails) {
    const query = `
SELECT 
per.*, fin.*
FROM
applicants_personal_details per
LEFT OUTER JOIN
financial_information fin ON fin.APPLICANT_NO = per.APPLICANT_NO
AND fin.APPLICANT_ID = per.APPLICANT_ID 
where per.APPLICANT_NO != 1 and per.APPLICANT_ID = ${basic_details.ID}
`;

    // APPLICANTS_DATA

    const customers = await db.executeQuery(query);

    if (basic_details.IS_MINOR == 1) {
        console.log("inside conditions", basic_details, depositeDetails);
        return {
            "custobj_join": null,
            "custadd_join_P_obj": null,
            "custadd_join_C_obj": null,
            "kyc1_join_input": null,
            "kyc2_join_input": null,
            "impairobj_join": null
        }
    }

    if (basic_details) {
        const h_applicantsData = basic_details.APPLICANTS_DATA || basic_details.APPLICANT_DATA || [];
        if (Array.isArray(h_applicantsData)) {
            for (let i = 0; i < customers.length; i++) {
                customers[i]["APPLICANTS_DATA"] = h_applicantsData.find((val) => val.APPLICANT_NO == customers[i]["APPLICANT_NO"]);
            }
        }
    }

    console.log(customers);

    const obj = {
        "custobj_join": [],
        "custadd_join_P_obj": [],
        "custadd_join_C_obj": [],
        "kyc1_join_input": [],
        "kyc2_join_input": [],
        "impairobj_join": []
    }

    for (const customer of customers) {
        const cust = {
            "reg_mobileno": Number(customer.MOBILE_NUMBER || 0),
            "reg_emailid": customer.EMAIL_ID,
            "introbranch": await getBranchFromCBS(basic_details.CREATED_BRANCH_ID),
            "typeofcustomer": 1,
            "annualincome": (customer.INCOME || 0).toString(),
            "smssubscription": serviceDetails.SMS_ALERT ? "Y" : "N",
            "middlename": customer.MIDDLE_NAME,
            "firstname": customer.FIRST_NAME,
            "lastname": customer.LAST_NAME,
            "createdfor": "A",
            "minor": customer.IS_MINOR == 1 ? "Y" : "N", // Fixed on 2026-04-07
            "birthdate": convertDate(customer.DATE_OF_BIRTH),
            "gender": customer.GENDER,
            "occupationid": Number(customer.PROFESSION),
            "title": customer['APPLICANTS_DATA'] ? customer['APPLICANTS_DATA'].CUSTOMER_TYPE : "",
            "idtproofid": Number(customer.ID_PROOF),
            "idtproofidno": customer.ID_PROOF_NUMBER,
            "proofdetailsid": Number(customer.PERMANENT_ADDRESS_PROOF),
            "addproofidno": customer.PERMANENT_ADDRESS_PROOF_NUMBER,
            "riskcat": Number(customer.RISK_CATEGORY),
            "specialcat": Number(customer.SPECIAL_CATEGORY),
            "panno": customer.PAN_NO, //"GTFDT8976M",
            "fatherspouse": customer.FATHER_OR_SPOUSE,
            "bankcode": 1,
            "brncode": await getBranchFromCBS(basic_details.CREATED_BRANCH_ID),
            "entrystatus": "F",
            "entryuser": await getUserNameByID(basic_details.MAKER_USER_ID),
            "verifiedby": await getUserNameByID(basic_details.CHACKER_USER_ID),
            "authuser": await getUserNameByID(basic_details.VERIFIER_USER_ID),

            "religion": Number(customer.RELIGION),
            "caste": Number(customer.CASTE),

            "fatherlnm": customer.F_OR_H_LAST_NAME,
            "fatherfnm": customer.F_OR_H_FIRST_NAME,
            "fathermnm": customer.F_OR_H_MIDDLE_NAME,

            "motherlname": customer.MOTHERS_LAST_NAME,
            "motherfname": customer.MOTHERS_NAME,
            "mothermname": customer.MOTHERS_MIDDLE_NAME,

            "fathertitle": customer.FATHER_TITLE,
            "mothertitle": customer.MOTHER_TITLE,
            "issuiddocplace": basic_details.DOCUMENTS_ISSUE_PLACE,
            "iddocissuauth": basic_details.DOCUMENTS_AUTHORITY,
            "maritalstatus": customer.MARITAL_STATUS, //married = 'M', single = 'U',Divorced:'D'
            "caste_code": Number(customer.CASTE),
            "jhsr": (customer.APPLICANT_NO - 1)
        }

        const isOldCustomer = (
            (customer['APPLICANTS_DATA'] && (
                customer['APPLICANTS_DATA'].IS_OLD_CUSTOMER === true ||
                customer['APPLICANTS_DATA'].IS_OLD_CUSTOMER === 1 ||
                customer['APPLICANTS_DATA'].IS_OLD_CUSTOMER === '1' ||
                customer['APPLICANTS_DATA'].IS_OLD_CUSTOMER === 'true'
            )) ||
            basic_details[`IS_OLD_CUSTOMER_${customer.APPLICANT_NO}`] == 1 ||
            basic_details[`IS_OLD_CUSTOMER_${customer.APPLICANT_NO}`] == '1' ||
            basic_details[`IS_OLD_CUSTOMER_${customer.APPLICANT_NO}`] === true
        );

        const custId = (customer['APPLICANTS_DATA'] && customer['APPLICANTS_DATA'].CUSTOMER_ID) || basic_details[`CUSTOMER_ID_${customer.APPLICANT_NO}`];

        if ((isOldCustomer || custId) && custId && String(custId).trim() !== '') {
            cust["customerid"] = String(custId).trim();
        }

        const p_add = await buildAddress(customer, basic_details, {
            prefix: "PERMANENT",
            addresstype: "P",
            pincode: Number(customer.PERMANENT_PINCODE || ""),
            includeEmail: true,
            includeEntryStatus: true,
            jhsr: (customer.APPLICANT_NO - 1)
        });

        const c_add = await buildAddress(customer, basic_details, {
            prefix: "CURRENT",
            addresstype: "C",
            pincode: Number(customer.CURRENT_PINCODE || ""),
            jhsr: (customer.APPLICANT_NO - 1)
        });

        const kyc_1 = {
            "kcc_status": "F",
            "entryuser": await getUserNameByID(basic_details.MAKER_USER_ID),
            "verifiedby": await getUserNameByID(basic_details.CHACKER_USER_ID),
            "bankcode": 1,
            "brncode": await getBranchFromCBS(basic_details.CREATED_BRANCH_ID),
            "jhsr": (customer.APPLICANT_NO - 1)
        }

        const kyc_2 = {
            "kcd_addproff": Number(customer.PERMANENT_ADDRESS_PROOF),
            "kcd_addidno": customer.PERMANENT_ADDRESS_PROOF_NUMBER,
            "kcd_idproof": Number(customer.ID_PROOF),
            "kcd_ididno": customer.ID_PROOF_NUMBER,
            "bankcode": 1,
            "brncode": await getBranchFromCBS(basic_details.CREATED_BRANCH_ID),
            "jhsr": (customer.APPLICANT_NO - 1)
        }

        const imp_join = (customer.IS_DISABLED == 1 || customer.IS_DISABLED == '1' || customer.IS_DISABLED === true) ? {
            "imp_difstatus": 1,
            "imp_typofimp": customer.TYPE_OF_DISABILITY || null,
            "imp_percentg": customer.DISABILITY_PERCENTAGE ? Number(customer.DISABILITY_PERCENTAGE) : null,
            "imp_udidnumbr": customer.UDID_NO || null,
            "imp_entuser": await getUserNameByID(basic_details.MAKER_USER_ID),
            "imp_entrydt": generateNewDate(),
            "imp_status": "A",
            "imp_authuser": await getUserNameByID(basic_details.VERIFIER_USER_ID),
            "imp_authydt": generateNewDate(),
            "jhsr": (customer.APPLICANT_NO - 1)
        } : null;

        obj['custobj_join'].push(cust);
        if (p_add) obj['custadd_join_P_obj'].push(p_add);
        if (c_add) obj['custadd_join_C_obj'].push(c_add);
        obj['kyc1_join_input'].push(kyc_1);
        obj['kyc2_join_input'].push(kyc_2);
        if (imp_join) {
            obj['impairobj_join'].push(imp_join);
        }
    }

    console.log("obj : ", obj);
    for (let o in obj) {
        if (obj[o].length == 0) {
            obj[o] = null;
        }
    }

    return obj;
}

async function getCurrent(basic_details, serviceDetails, depositeDetails) {
    const query = `
SELECT 
per.*, fin.*
FROM
applicants_personal_details per
LEFT OUTER JOIN
financial_information fin ON fin.APPLICANT_NO = per.APPLICANT_NO
AND fin.APPLICANT_ID = per.APPLICANT_ID 
where per.APPLICANT_NO != 1 and per.APPLICANT_ID = ${basic_details.ID}
`;

    // APPLICANTS_DATA

    const customers = await db.executeQuery(query);

    if (depositeDetails.ACCOUNT_TYPE != 'C') {
        return {
            "custobj_const": null,
            "custadd_const_P_obj": null,
            "custadd_const_C_obj": null,
            "kyc1_const_input": null,
            "kyc2_const_input": null,
            "impairobj_const": null
        }
    }

    if (basic_details) {
        const c_applicantsData = basic_details.APPLICANTS_DATA || basic_details.APPLICANT_DATA || [];
        if (Array.isArray(c_applicantsData)) {
            for (let i = 0; i < customers.length; i++) {
                customers[i]["APPLICANTS_DATA"] = c_applicantsData.find((val) => val.APPLICANT_NO == customers[i]["APPLICANT_NO"]);
            }
        }
    }

    const obj = {
        "custobj_const": [],
        "custadd_const_P_obj": [],
        "custadd_const_C_obj": [],
        "kyc1_const_input": [],
        "kyc2_const_input": [],
        "impairobj_const": []
    }

    for (const customer of customers) {
        const cust = {
            "reg_mobileno": (customer.MOBILE_NUMBER || 0),
            "reg_emailid": customer.EMAIL_ID,
            "introbranch": await getBranchFromCBS(basic_details.CREATED_BRANCH_ID),
            "typeofcustomer": 1,
            "annualincome": (customer.INCOME !== undefined && customer.INCOME !== null) ? customer.INCOME.toString() : "0",
            "smssubscription": (serviceDetails && serviceDetails.SMS_ALERT) ? "Y" : "N",
            "middlename": customer.MIDDLE_NAME,
            "firstname": customer.FIRST_NAME,
            "lastname": customer.LAST_NAME,
            "createdfor": "A",
            "minor": customer.IS_MINOR == 1 ? "Y" : "N", // Fixed on 2026-04-07
            "birthdate": convertDate(customer.DATE_OF_BIRTH),
            "gender": customer.GENDER,
            "occupationid": Number(customer.PROFESSION),
            "title": customer['APPLICANTS_DATA'] ? customer['APPLICANTS_DATA'].CUSTOMER_TYPE : "",
            "idtproofid": Number(customer.ID_PROOF),
            "idtproofidno": customer.ID_PROOF_NUMBER,
            "proofdetailsid": Number(customer.PERMANENT_ADDRESS_PROOF),
            "addproofidno": customer.PERMANENT_ADDRESS_PROOF_NUMBER,
            "riskcat": Number(customer.RISK_CATEGORY),
            "specialcat": Number(customer.SPECIAL_CATEGORY),
            "panno": customer.PAN_NO, //"GTFDT8976M",
            "fatherspouse": customer.FATHER_OR_SPOUSE,
            "bankcode": 1,
            "brncode": await getBranchFromCBS(basic_details.CREATED_BRANCH_ID),
            "entrystatus": "F",
            "entryuser": await getUserNameByID(basic_details.MAKER_USER_ID),
            "verifiedby": await getUserNameByID(basic_details.CHACKER_USER_ID),
            "authuser": await getUserNameByID(basic_details.VERIFIER_USER_ID),

            "religion": Number(customer.RELIGION),
            "caste": Number(customer.CASTE),

            "fatherlnm": customer.F_OR_H_LAST_NAME,
            "fatherfnm": customer.F_OR_H_FIRST_NAME,
            "fathermnm": customer.F_OR_H_MIDDLE_NAME,

            "motherlname": customer.MOTHERS_LAST_NAME,
            "motherfname": customer.MOTHERS_NAME,
            "mothermname": customer.MOTHERS_MIDDLE_NAME,

            "fathertitle": customer.FATHER_TITLE,
            "mothertitle": customer.MOTHER_TITLE,
            "issuiddocplace": basic_details.DOCUMENTS_ISSUE_PLACE,
            "iddocissuauth": basic_details.DOCUMENTS_AUTHORITY,
            "maritalstatus": customer.MARITAL_STATUS, //married = 'M', single = 'U',Divorced:'D'
            "caste_code": Number(customer.CASTE),
            "jhsr": (customer.APPLICANT_NO - 1)
        }

        const isOldCustomerConst = (
            (customer['APPLICANTS_DATA'] && (
                customer['APPLICANTS_DATA'].IS_OLD_CUSTOMER === true ||
                customer['APPLICANTS_DATA'].IS_OLD_CUSTOMER === 1 ||
                customer['APPLICANTS_DATA'].IS_OLD_CUSTOMER === '1' ||
                customer['APPLICANTS_DATA'].IS_OLD_CUSTOMER === 'true'
            )) ||
            basic_details[`IS_OLD_CUSTOMER_${customer.APPLICANT_NO}`] == 1 ||
            basic_details[`IS_OLD_CUSTOMER_${customer.APPLICANT_NO}`] == '1' ||
            basic_details[`IS_OLD_CUSTOMER_${customer.APPLICANT_NO}`] === true
        );

        const custIdConst = (customer['APPLICANTS_DATA'] && customer['APPLICANTS_DATA'].CUSTOMER_ID) || basic_details[`CUSTOMER_ID_${customer.APPLICANT_NO}`];

        if ((isOldCustomerConst || custIdConst) && custIdConst && String(custIdConst).trim() !== '') {
            cust["customerid"] = String(custIdConst).trim();
        }

        const p_add = await buildAddress(customer, basic_details, {
            prefix: "PERMANENT",
            addresstype: "P",
            pincode: customer.PERMANENT_PINCODE,
            includeEmail: true,
            includeEntryStatus: true,
            jhsr: (customer.APPLICANT_NO - 1)
        });

        const c_add = await buildAddress(customer, basic_details, {
            prefix: "CURRENT",
            addresstype: "C",
            pincode: customer.CURRENT_PINCODE,
            jhsr: (customer.APPLICANT_NO - 1)
        });

        const kyc_1 = {
            "kcc_status": "F",
            "entryuser": await getUserNameByID(basic_details.MAKER_USER_ID),
            "verifiedby": await getUserNameByID(basic_details.CHACKER_USER_ID),
            "bankcode": 1,
            "brncode": await getBranchFromCBS(basic_details.CREATED_BRANCH_ID),
            "jhsr": (customer.APPLICANT_NO - 1)
        }

        const kyc_2 = {
            "kcd_addproff": Number(customer.PERMANENT_ADDRESS_PROOF),
            "kcd_addidno": customer.PERMANENT_ADDRESS_PROOF_NUMBER,
            "kcd_idproof": Number(customer.ID_PROOF),
            "kcd_ididno": customer.ID_PROOF_NUMBER,
            "bankcode": 1,
            "brncode": await getBranchFromCBS(basic_details.CREATED_BRANCH_ID),
            "jhsr": (customer.APPLICANT_NO - 1)
        }

        const imp_const = (customer.IS_DISABLED == 1 || customer.IS_DISABLED == '1' || customer.IS_DISABLED === true) ? {
            "imp_difstatus": 1,
            "imp_typofimp": customer.TYPE_OF_DISABILITY || null,
            "imp_percentg": customer.DISABILITY_PERCENTAGE ? Number(customer.DISABILITY_PERCENTAGE) : null,
            "imp_udidnumbr": customer.UDID_NO || null,
            "imp_entuser": await getUserNameByID(basic_details.MAKER_USER_ID),
            "imp_entrydt": generateNewDate(),
            "imp_status": "A",
            "imp_authuser": await getUserNameByID(basic_details.VERIFIER_USER_ID),
            "imp_authydt": generateNewDate(),
            "jhsr": (customer.APPLICANT_NO - 1)
        } : null;

        obj['custobj_const'].push(cust);
        if (p_add) obj['custadd_const_P_obj'].push(p_add);
        if (c_add) obj['custadd_const_C_obj'].push(c_add);
        obj['kyc1_const_input'].push(kyc_1);
        obj['kyc2_const_input'].push(kyc_2);
        if (imp_const) {
            obj['impairobj_const'].push(imp_const);
        }
    }

    for (let o in obj) {
        if (obj[o].length == 0) {
            obj[o] = null;
        }
    }

    return obj;
}

async function getDocument(NAME, arr) {
    let filelink = ''
    if (!arr || !Array.isArray(arr)) return '';
    for (let doc of arr) {
        if (doc && doc.DOCUMENT_NAME == NAME) {
            filelink = doc.FILE_LINK;
            break;
        }
    }

    if (filelink) {
        try {
            let pathD = filelink;

            let res = await fs.readFile(pathD, { encoding: 'utf-8' });

            res = res.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/i, '');
            return res;
        } catch (e) {
            console.error(`Error reading document file ${filelink}:`, e.message);
            return '';
        }
    } else return '';
}


function convertDate(date) {
    if (!date) return "";
    if (typeof date === 'string') {
        if (date.includes('/')) {
            let parts = date.split('/');
            if (parts.length === 3) return `${parts[0]}-${parts[1]}-${parts[2]}`;
        }
        if (date.includes('-')) {
            let parts = date.split('T')[0].split('-');
            if (parts.length === 3) {
                if (parts[0].length === 4) {
                    return `${parts[2]}-${parts[1]}-${parts[0]}`;
                }
                return `${parts[0]}-${parts[1]}-${parts[2]}`;
            }
        }
    }
    try {
        let d = new Date(date);
        if (!isNaN(d.getTime())) {
            return `${addZ(d.getDate())}-${addZ(d.getMonth() + 1)}-${d.getFullYear()}`;
        }
    } catch (e) { }
    return String(date);
}


function addZ(n) { return n < 10 ? '0' + n : '' + n; }

function generateNewDate(time = true) {
    let day = new Date().getDate();
    let month = new Date().getMonth() + 1;
    let year = new Date().getFullYear();

    let hour = new Date().getHours();
    let minute = new Date().getMinutes();
    let second = new Date().getSeconds();



    let date = `${addZ(day)}-${addZ(month)}-${year} ${addZ(hour)}:${addZ(minute)}:${addZ(second)}`

    if (time == false) {
        date = `${addZ(day)}-${addZ(month)}-${year}`
    }

    return date;
}

/**
 * Checks whether a value is present and not an empty/placeholder string.
 */
function isFieldFilled(val) {
    if (val === undefined || val === null) return false;
    const str = String(val).trim();
    return str !== '' && str.toLowerCase() !== 'null' && str.toLowerCase() !== 'undefined';
}

/**
 * Checks whether an applicant or guardian record has the given address type filled.
 */
function hasAddress(record, prefix) {
    if (!record) return false;
    return isFieldFilled(record[`${prefix}_ADDRESS`]) || isFieldFilled(record[`${prefix}_LANDMARK`]);
}

/**
 * Builds a CBS address object (P, C, or O), or returns null when that address is not filled.
 */
async function buildAddress(record, basicR, { prefix, addresstype, pincode, includeEmail = false, includeEntryStatus = false, jhsr = undefined }) {
    if (!hasAddress(record, prefix)) return null;
    const addr = {
        "addresstype": addresstype,
        ...(includeEmail ? { "emailid": record.EMAIL_ID } : {}),
        "countryid": 356,
        "stateid": await getStateCode(record[`${prefix}_STATE`]),
        "districtid": await getDistCode(record[`${prefix}_DISTRICT`]),
        "talukaid": await getTalukaCode(record[`${prefix}_TALUKA`]),
        "cityid": await getCityCode(record[`${prefix}_CITY`]),
        "areaid": await getAreaCode(record[`${prefix}_AREA`]),
        "regionid": 1,
        "pincode": pincode,
        // "sequenceno": 1,
        "bankcode": 1,
        "brncode": await getBranchFromCBS(basicR.CREATED_BRANCH_ID),
        ...(includeEntryStatus ? { "entrystatus": "F" } : {}),
        "entryuser": await getUserNameByID(basicR.MAKER_USER_ID),
        "verifiedby": await getUserNameByID(basicR.CHACKER_USER_ID),
        "authuser": await getUserNameByID(basicR.VERIFIER_USER_ID),
        "addressline1": record[`${prefix}_LANDMARK`] || "",
        "apartmentbuilding": record[`${prefix}_ADDRESS`] || ""
    };
    if (jhsr !== undefined) {
        addr.jhsr = jhsr;
    }
    return addr;
}


// console.log("current date = ",generateNewDate());

async function getStateCode(id) {
    if (!id) return 1;
    try {
        await ensureConnection();

        let stateQ = `select STATEID from state_master where ID=?`;

        let [stateR, stateF] = await connection.execute(stateQ, [id]);

        console.log("stateR", stateR);

        if (stateR.length > 0) {
            return stateR[0].STATEID ? Number(stateR[0].STATEID) : 1;
        } else {
            return 1;
        }
    } catch (error) {
        console.log(error);
        return 1;

    }
}

async function getDistCode(id) {
    if (!id) return 1;
    try {
        await ensureConnection();

        let distQ = `select DISTRICTID from district_master where ID=?`;

        let [distR, distF] = await connection.execute(distQ, [id]);

        console.log("distR", distR);

        if (distR.length > 0) {
            return distR[0].DISTRICTID ? Number(distR[0].DISTRICTID) : 1;
        } else {
            return 1;
        }
    } catch (error) {
        return 1;
    }
}

async function getTalukaCode(id) {
    if (!id) return 1;
    try {
        await ensureConnection();

        let talukaQ = `select TALUKAID from taluka_master where ID=?`;

        let [talukaR, talukaF] = await connection.execute(talukaQ, [id]);

        console.log("talukaR", talukaR);

        if (talukaR.length > 0) {
            return talukaR[0].TALUKAID ? Number(talukaR[0].TALUKAID) : 1;
        } else {
            return 1;
        }
    } catch (error) {
        return 1;
    }
}

async function getCityCode(id) {
    if (!id) return 1;
    try {
        await ensureConnection();

        let cityQ = `select CITYID from city_master where ID=?`;

        let [cityR, cityF] = await connection.execute(cityQ, [id]);

        console.log("cityR", cityR);

        if (cityR.length > 0) {
            return cityR[0].CITYID ? Number(cityR[0].CITYID) : 1;
        } else {
            return 1;
        }
    } catch (error) {
        return 1;
    }
}

async function getAreaCode(id) {
    if (!id) return 1;
    try {
        await ensureConnection();

        let areaQ = `select AREAID from address_master where ID=?`;

        let [areaR, areaF] = await connection.execute(areaQ, [id]);

        console.log("areaR", areaR);

        if (areaR.length > 0) {
            return areaR[0].AREAID ? Number(areaR[0].AREAID) : 1;
        } else {
            return 1;
        }
    } catch (error) {
        return 1;
    }
}

async function getBranchFromCBS(branchID) {
    if (!branchID) return 1;
    let branchQ = `select BRANCH_CODE from branch_master where ID = ?`;

    let [branchR, branchF] = await db.executeQueryData(branchQ, [branchID], '');

    console.log("branchR", branchR);

    if (branchR) {
        return branchR.BRANCH_CODE ? Number(branchR.BRANCH_CODE) : 1;
    } else {
        return 1;
    }

}

async function getUserNameByID(id) {
    if (!id) return '-';
    let getUserQ = `select CBS_USER_NAME from user_master where ID = ?`;

    let [userR, userF] = await db.executeQueryData(getUserQ, [id], '');

    console.log("userR", userR);

    if (userR) {
        return userR.CBS_USER_NAME ? userR.CBS_USER_NAME : '-';
    } else {
        return '-';
    }
}

exports.getMasters = async (req, res) => {

    try {

        await ensureConnection();


        let masterCode = req.body.code;
        let filter = req.body.filter || '';

        let masterQ = `select NAME from masters_list where ID = ?`

        let [masterR, masterF] = await connection.execute(masterQ, [masterCode]);

        console.log("userR", masterR);

        let table_name = ``

        if (masterR.length > 0) {
            if (masterR[0].NAME) {
                table_name = masterR[0].NAME;

                let getMasterQ = `select * from ${table_name} where 1 ${filter}`

                let [result, resultF] = await connection.query(getMasterQ);

                res.send({
                    "code": 200,
                    "data": result
                })

            } else {
                res.send({
                    "code": 200,
                    "message": "no data",
                    "data": []
                });
            }

        } else {
            res.send({
                "code": 200,
                "message": "no data",
                "data": []
            })
        }
    } catch (error) {
        console.log(error);
        res.send({
            "code": 400,
            "message": "failed"
        })
    }


}

const RELATION_LABELS = {
    'A': 'Father',
    'B': 'Mother',
    'C': 'Brother',
    'D': 'Sister',
    'E': 'Son',
    'F': 'Daughter',
    'G': 'Husband',
    'H': 'Wife',
    'I': 'Grand Father',
    'J': 'Grand Mother',
    'K': 'Aunty',
    'L': 'Cousin',
    'M': 'Daughter in law',
    'N': 'Father in law',
    'O': 'Friend',
    'P': 'Grand Daughter',
    'Q': 'Grand Son',
    'R': 'Mother in law',
    'S': 'Nephew',
    'T': 'Uncle',
    'U': 'Sister in law',
    'V': 'Other'
};

/**
 * Maps a nominee relation code ('A'-'V') stored in the DB to its CBS label.
 */
function Relation(code) {
    if (!code) return '';
    const key = String(code).trim().toUpperCase();
    return RELATION_LABELS[key] || '';
}

function formatCbsDateToDDMMYYYY(raw) {
    const val = cleanCbsVal(raw);
    if (!val) return '';

    // ISO timestamps from CBS (e.g. "1999-06-30T18:30:00.000+00:00" = "01/07/1999" IST)
    if (/^\d{4}-\d{2}-\d{2}T/.test(val)) {
        const dt = new Date(val);
        if (!isNaN(dt.getTime())) {
            const ist = new Date(dt.getTime() + 5.5 * 60 * 60 * 1000);
            const dd = String(ist.getUTCDate()).padStart(2, '0');
            const mm = String(ist.getUTCMonth() + 1).padStart(2, '0');
            const yyyy = String(ist.getUTCFullYear());
            return `${dd}/${mm}/${yyyy}`;
        }
    }

    const datePart = val.split(' ')[0].split('T')[0].replace(/[-.]/g, '/');
    const parts = datePart.split('/').filter(Boolean);
    if (parts.length !== 3) return '';
    if (parts[0].length === 4) {
        return `${parts[2].padStart(2, '0')}/${parts[1].padStart(2, '0')}/${parts[0]}`;
    }
    if (parts[2].length === 4) {
        return `${parts[0].padStart(2, '0')}/${parts[1].padStart(2, '0')}/${parts[2]}`;
    }
    return '';
}

function calcAgeFromDDMMYYYY(dobStr) {
    if (!dobStr) return 0;
    const parts = String(dobStr).split('/');
    if (parts.length !== 3) return 0;
    const day = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10);
    const year = parseInt(parts[2], 10);
    if (!year || year <= 1900 || month < 1 || month > 12 || day < 1 || day > 31) return 0;
    const today = new Date();
    let age = today.getFullYear() - year;
    const mDiff = (today.getMonth() + 1) - month;
    if (mDiff < 0 || (mDiff === 0 && today.getDate() < day)) {
        age--;
    }
    return age >= 0 ? age : 0;
}

function mapCbsRelationToCode(rawRel) {
    const clean = cleanCbsVal(rawRel);
    if (!clean) return { relation: '', otherRelation: '' };
    const upper = clean.toUpperCase();
    if (RELATION_LABELS[upper]) {
        return { relation: upper, otherRelation: '' };
    }
    const norm = clean.toLowerCase().replace(/[^a-z]/g, '');
    for (const [code, label] of Object.entries(RELATION_LABELS)) {
        if (label.toLowerCase().replace(/[^a-z]/g, '') === norm) {
            return { relation: code, otherRelation: '' };
        }
    }
    if (norm === 'aunt') return { relation: 'K', otherRelation: '' };
    return { relation: 'V', otherRelation: clean };
}

function mapCbsNominees(rawNominees) {
    const list = Array.isArray(rawNominees)
        ? rawNominees
        : (rawNominees && typeof rawNominees === 'object' ? [rawNominees] : []);
    if (list.length === 0) return [];

    const mapped = [];
    for (const n of list) {
        if (!n || typeof n !== 'object') continue;
        const name = cleanCbsVal(n.NOM_NAME || n.NOMINEE_NAME);
        const addr = cleanCbsVal(n.NOM_ADDR || n.NOMINEE_ADDRESS);
        if (!name && !addr) continue;

        const dob = formatCbsDateToDDMMYYYY(n.NOM_BIRDT || n.DOB || n.NOMINEE_DOB);
        const age = calcAgeFromDDMMYYYY(dob);
        const { relation, otherRelation } = mapCbsRelationToCode(n.NOM_RELAT || n.RELATION);
        const rawType = cleanCbsVal(n.NOMINEE_TYPE || n.NOMINATION_TYPE).toUpperCase();
        const nominationType = (rawType === 'SC' || rawType === 'SUCCESSIVE') ? 'Successive' : 'Simultaneous';
        const guardianName = cleanCbsVal(n.GUARDIAN_NAME || n.NOMDTLR_CARETAKER || n.APONITED_NAME);
        const guardianAddr = cleanCbsVal(n.GUARDIAN_ADDRESS || n.APONITED_ADDRESS);
        const isMinor = (age > 0 && age < 18) || rawType === 'M' || String(n.MINOR || '').toUpperCase() === 'Y' || !!guardianName;
        const rawPct = Number(n.SHARE_PERCENTAGE ?? n.NOM_PER ?? n.PERCENTAGE ?? 0);

        mapped.push({
            NOMINEE_NAME: name,
            NOMINEE_ADDRESS: addr,
            DOB: dob,
            NOMINEE_DOB: dob,
            NOMINEE_AGE: age,
            IS_MINOR: isMinor ? 1 : 0,
            RELATION: relation,
            OTHER_RELATION: otherRelation,
            APONITED_NAME: guardianName,
            APONITED_ADDRESS: guardianAddr,
            NOMINATION_TYPE: nominationType,
            SHARE_PERCENTAGE: (!isNaN(rawPct) && rawPct > 0) ? rawPct : 0,
            SCHEMECODE: cleanCbsVal(n.SCHEMECODE),
            ACCOUNTNO: cleanCbsVal(n.ACCOUNTNO)
        });
        if (mapped.length >= 4) break;
    }

    if (mapped.length > 0 && mapped.every((m) => !m.SHARE_PERCENTAGE) && mapped[0].NOMINATION_TYPE === 'Simultaneous') {
        const basePct = Math.floor(100 / mapped.length);
        let rem = 100 - (basePct * mapped.length);
        for (let i = 0; i < mapped.length; i++) {
            mapped[i].SHARE_PERCENTAGE = basePct + (rem > 0 ? 1 : 0);
            if (rem > 0) rem--;
        }
    }
    return mapped;
}

function cleanCbsVal(val) {
    if (val === undefined || val === null) return '';
    const str = String(val).trim();
    if (!str || str.toLowerCase() === 'null' || str.toLowerCase() === 'undefined') return '';
    return str;
}

function normalizeCbsImageDataUrl(raw) {
    const val = cleanCbsVal(raw);
    if (!val || val.length < 32) return '';
    if (/^data:image\/[a-zA-Z0-9+.-]+;base64,/i.test(val)) {
        return val;
    }
    const cleaned = val.replace(/\s+/g, '');
    const mime = cleaned.startsWith('iVBOR') ? 'image/png' : 'image/jpeg';
    return `data:${mime};base64,${cleaned}`;
}

async function resolveMasterId(table, conditions) {
    try {
        await ensureConnection();
        const clauses = [];
        const params = [];
        for (const [col, val] of conditions) {
            const clean = cleanCbsVal(val);
            if (!clean) return null;
            clauses.push(`TRIM(${col}) = ?`);
            params.push(clean);
        }
        if (clauses.length === 0) return null;
        const q = `SELECT ID FROM ${table} WHERE ${clauses.join(' AND ')} LIMIT 1`;
        const [rows] = await connection.execute(q, params);
        return rows.length > 0 ? Number(rows[0].ID) : null;
    } catch (e) {
        console.error(`Error resolving master ID from ${table}:`, e.message);
        return null;
    }
}

async function resolveAddressFromCBS(addrObj) {
    if (!addrObj || typeof addrObj !== 'object') return null;

    const stateCode = cleanCbsVal(addrObj.STATEID);
    const distCode = cleanCbsVal(addrObj.DISTRICTID);
    const talukaCode = cleanCbsVal(addrObj.TALUKAID);
    const cityCode = cleanCbsVal(addrObj.CITYID);
    const areaCode = cleanCbsVal(addrObj.AREAID);

    const pincode = cleanCbsVal(addrObj.PINCODE);

    const stateId = stateCode ? await resolveMasterId('state_master', [['STATEID', stateCode]]) : null;
    const districtId = distCode ? await resolveMasterId('district_master', [['STATEID', stateCode], ['DISTRICTID', distCode]]) : null;
    const talukaId = talukaCode ? await resolveMasterId('taluka_master', [['STATEID', stateCode], ['DISTRICTID', distCode], ['TALUKAID', talukaCode]]) : null;

    let cityId = cityCode ? await resolveMasterId('city_master', [['STATEID', stateCode], ['DISTRICTID', distCode], ['TALUKAID', talukaCode], ['CITYID', cityCode]]) : null;
    if (!cityId && cityCode) {
        cityId = await resolveMasterId('city_master', [['STATEID', stateCode], ['DISTRICTID', distCode], ['CITYID', cityCode]]);
    }

    let areaId = areaCode ? await resolveMasterId('address_master', [['STATEID', stateCode], ['DISTRICTID', distCode], ['TALUKAID', talukaCode], ['CITYID', cityCode], ['AREAID', areaCode]]) : null;
    if (!areaId && areaCode && pincode) {
        areaId = await resolveMasterId('address_master', [['STATEID', stateCode], ['DISTRICTID', distCode], ['AREA_PINCODE', pincode], ['AREAID', areaCode]]);
    }
    if (!areaId && areaCode && cityCode) {
        areaId = await resolveMasterId('address_master', [['STATEID', stateCode], ['DISTRICTID', distCode], ['CITYID', cityCode], ['AREAID', areaCode]]);
    }
    if (!areaId && areaCode && pincode) {
        areaId = await resolveMasterId('address_master', [['AREA_PINCODE', pincode], ['AREAID', areaCode]]);
    }

    const addrParts = [];
    for (const part of [addrObj.FLATPLOTNO, addrObj.FLOORNO, addrObj.APARTMENTBUILDING, addrObj.STREETNAME]) {
        const v = cleanCbsVal(part);
        if (v && !addrParts.includes(v)) addrParts.push(v);
    }
    const line1 = cleanCbsVal(addrObj.ADDRESSLINE1);
    const landmarkRaw = cleanCbsVal(addrObj.LANDMARK);

    let addressLine = addrParts.join(', ');
    if (!addressLine && line1) {
        addressLine = line1;
    }

    const landmarkParts = [];
    if (line1 && line1 !== addressLine) landmarkParts.push(line1);
    if (landmarkRaw && !landmarkParts.includes(landmarkRaw)) landmarkParts.push(landmarkRaw);

    return {
        ADDRESSTYPE: cleanCbsVal(addrObj.ADDRESSTYPE).toUpperCase(),
        STATE: stateId,
        DISTRICT: districtId,
        TALUKA: talukaId,
        CITY: cityId,
        AREA: areaId,
        PINCODE: cleanCbsVal(addrObj.PINCODE),
        ADDRESS: addressLine,
        LANDMARK: landmarkParts.join(', '),
        EMAILID: cleanCbsVal(addrObj.EMAILID || addrObj.EMAIL)
    };
}

exports.getCustomer = async (req, res) => {
    try {
        let search_mode = req.body.mode;
        let search_key = 'customerCode';
        let search_value = req.body.CUSTOMER_ID;
        if (search_mode == 'CUSTOMER_ID') {
            search_key = 'customerCode';
            search_value = req.body.CUSTOMER_ID;
        } else if (search_mode == 'AADHAAR_NO') {
            search_key = 'adharNo'
            search_value = req.body.AADHAAR_NO;
        } else if (search_mode == 'PAN') {
            search_key = 'panCardNo';
            search_value = req.body.PAN_NO;
        }


        let getCustomer = `${config[mode].api.host}:${config[mode].api.port}${config[mode].api.routes[2].url}${search_key}=${search_value}`

        let bearerKey = await getJWTToken();

        let configuration = {
            headers: { "Authorization": `Bearer ${bearerKey}`, "userName": 'PoojaS', "bankName": "LIST Software Pvt. Ltd", "branchName": "Sangli", "callerSystem": "Sys106" }
        }
        if (config[mode].api.isproxy) {
            configuration.proxy = proxy;
        }

        let customerData = await getRequest(getCustomer, configuration);

        console.log("customerData", customerData);

        if (
            !customerData ||
            customerData.message === 'Member Details Not Found' ||
            customerData.Message === 'Member Details Not Found' ||
            customerData['Message'] === 'Member Details Not Found' ||
            !customerData['Customer Details']
        ) {
            return res.send({
                "code": 404,
                "message": "customer is freeze or is new customer"
            });
        }

        const cd = customerData['Customer Details'] || {};
        const kyc = customerData['KYC Details'] || {};
        const impRaw = customerData['Impairment Details'] || customerData['Disability Details'] || customerData['impairmentDetails'] || {};
        const imp = Array.isArray(impRaw) ? (impRaw[0] || {}) : impRaw;
        const mappedNominees = mapCbsNominees(
            customerData['Nominee Details'] || customerData['nomineeDetails'] || customerData['NOMINEE_DETAILS']
        );
        const rawAddrs = Array.isArray(customerData['Address Details'])
            ? customerData['Address Details']
            : (customerData['Address Details'] ? [customerData['Address Details']] : []);

        const resolvedAddresses = {};
        let addrEmail = '';
        for (const rawAddr of rawAddrs) {
            const resolved = await resolveAddressFromCBS(rawAddr);
            if (resolved) {
                const typeKey = resolved.ADDRESSTYPE || 'P';
                if (!resolvedAddresses[typeKey]) {
                    resolvedAddresses[typeKey] = resolved;
                }
                if (!addrEmail && resolved.EMAILID) {
                    addrEmail = resolved.EMAILID;
                }
            }
        }

        const kycImages = {};
        const photoImg = normalizeCbsImageDataUrl(kyc.KCD_PHOTO || kyc.PHOTO_IMAGE || customerData.PHOTO_IMAGE || cd.KCD_PHOTO || cd.PHOTO_IMAGE);
        const idDocImg = normalizeCbsImageDataUrl(kyc.KCD_IDDOCIMAGE || customerData.KCD_IDDOCIMAGE || cd.KCD_IDDOCIMAGE);
        const addDocImg = normalizeCbsImageDataUrl(kyc.KCD_ADDDOCIMAGE || customerData.KCD_ADDDOCIMAGE || cd.KCD_ADDDOCIMAGE);
        const signImg = normalizeCbsImageDataUrl(kyc.SIGN_IMAGE || customerData.SIGN_IMAGE || cd.SIGN_IMAGE || kyc.KCD_SIGN || kyc.KCD_SIGNIMAGE || kyc.SIGNATURE_IMAGE || kyc.SIGNIMAGE || cd.KCD_SIGN || cd.SIGNATURE_IMAGE);
        if (photoImg) kycImages.PHOTO = photoImg;
        if (idDocImg) kycImages.ID_PROOF_IMAGE = idDocImg;
        if (addDocImg) kycImages.ADDRESS_PROOF_IMAGE = addDocImg;
        if (signImg) {
            kycImages.SIGN_IMAGE = signImg;
            kycImages.SIGNATURE_IMAGE = signImg;
        }

        const permAddr = resolvedAddresses['P'] || {};
        const currAddr = resolvedAddresses['C'] || resolvedAddresses['R'] || resolvedAddresses['P'] || {};
        const offAddr = resolvedAddresses['O'] || {};

        let res_body = {
            CUSTOMER_ID: cd.CUSTOMERID,
            CUSTUIN: cd.CUSTUIN,
            FIRST_NAME: cd.FIRSTNAME,
            MIDDLE_NAME: cd.MIDDLENAME,
            LAST_NAME: cd.LASTNAME,
            MOBILE: cd.REG_MOBILENO,
            EMAIL_ID: cleanCbsVal(cd.REG_EMAILID || cd.EMAILID || cd.EMAIL || addrEmail),
            PAN: cd.PANNO,
            TITLE: cd.TITLE,
            BIRTHDATE: cd.BIRTHDATE,
            GENDER: cd.GENDER,
            MINOR: cd.MINOR,
            GUARDIAN_ID: cleanCbsVal(cd.GUARDIANID),
            RELATION_WITH_MINOR: cleanCbsVal(cd.RELATIONWITHMINOR),
            ANNUAL_INCOME: cleanCbsVal(cd.ANNUALINCOME),
            SMS_SUBSCRIPTION: cleanCbsVal(cd.SMSSUBSCRIPTION),

            RISKCAT: cleanCbsVal(cd.RISKCAT),
            OCCUPATION: cleanCbsVal(cd.OCCUPATIONID),
            SPECIAL_CATEGORY: cleanCbsVal(cd.SPECIALCAT || cd.SPLCAT),
            RELIGION: cleanCbsVal(cd.RELIGION),
            CASTE: cleanCbsVal(cd.CASTE),
            MARITAL_STATUS: cleanCbsVal(cd.MARITALSTATUS),

            FATHER_OR_SPOUSE: cleanCbsVal(cd.FATHERSPOUSE),
            F_OR_H_FIRST_NAME: cleanCbsVal(cd.FATHERFNM),
            F_OR_H_MIDDLE_NAME: cleanCbsVal(cd.FATHERMNM),
            F_OR_H_LAST_NAME: cleanCbsVal(cd.FATHERLNM),
            FATHER_TITLE: cleanCbsVal(cd.FATHERTITLE),

            MOTHERS_NAME: cleanCbsVal(cd.MOTHERFNAME),
            MOTHERS_MIDDLE_NAME: cleanCbsVal(cd.MOTHERMNAME),
            MOTHERS_LAST_NAME: cleanCbsVal(cd.MOTHERLNAME),
            MOTHER_TITLE: cleanCbsVal(cd.MOTHERTITLE),

            ID_PROOF: cleanCbsVal(cd.IDTPROOFID || kyc.KCD_IDPROOF),
            ID_PROOF_NUMBER: cleanCbsVal(cd.IDTPROOFIDNO || kyc.KCD_IDIDNO),
            ADDRESS_PROOF: cleanCbsVal(cd.PROOFDETAILSID || kyc.KCD_ADDPROFF),
            ADDRESS_PROOF_NUMBER: cleanCbsVal(cd.ADDPROOFIDNO || kyc.KCD_ADDIDNO),

            DOCUMENTS_AUTHORITY: cleanCbsVal(cd.IDDOCISSUAUTH),
            DOCUMENTS_ISSUE_PLACE: cleanCbsVal(cd.ISSUIDDOCPLACE),

            IS_DISABLED: (
                imp.IMP_DIFSTATUS == 1 || imp.IMP_DIFSTATUS === '1' || imp.IMP_DIFSTATUS === 'Y' || imp.IMP_DIFSTATUS === true ||
                imp.imp_difstatus == 1 || imp.imp_difstatus === '1' || imp.imp_difstatus === true ||
                cd.IS_DISABLED == 1 || cd.IS_DISABLED === '1' || cd.IS_DISABLED === 'Y' ||
                !!cleanCbsVal(imp.IMP_TYPOFIMP || imp.imp_typofimp || cd.IMP_TYPOFIMP || cd.TYPE_OF_DISABILITY)
            ) ? 1 : 0,
            TYPE_OF_DISABILITY: cleanCbsVal(imp.IMP_TYPOFIMP || imp.imp_typofimp || imp.TYPEOFIMPAIRMENT || imp.CODE || cd.IMP_TYPOFIMP || cd.TYPE_OF_DISABILITY),
            DISABILITY_PERCENTAGE: cleanCbsVal(imp.IMP_PERCENTG || imp.imp_percentg || imp.DISABILITY_PERCENTAGE || cd.IMP_PERCENTG || cd.DISABILITY_PERCENTAGE),
            UDID_NO: cleanCbsVal(imp.IMP_UDIDNUMBR || imp.imp_udidnumbr || imp.UDID_NO || cd.IMP_UDIDNUMBR || cd.UDID_NO),

            ALREADY_EXIST: customerData['Having individual account'] ?? customerData['Having individual account:'],

            ADDRESSES: resolvedAddresses,

            // Flat Permanent Address fields (resolved to local master primary IDs)
            PERMANENT_STATE: permAddr.STATE ?? null,
            PERMANENT_DISTRICT: permAddr.DISTRICT ?? null,
            PERMANENT_TALUKA: permAddr.TALUKA ?? null,
            PERMANENT_CITY: permAddr.CITY ?? null,
            PERMANENT_AREA: permAddr.AREA ?? null,
            PERMANENT_PINCODE: permAddr.PINCODE || '',
            PERMANENT_ADDRESS: permAddr.ADDRESS || '',
            PERMANENT_LANDMARK: permAddr.LANDMARK || '',

            // Flat Current Address fields (resolved to local master primary IDs)
            CURRENT_STATE: currAddr.STATE ?? null,
            CURRENT_DISTRICT: currAddr.DISTRICT ?? null,
            CURRENT_TALUKA: currAddr.TALUKA ?? null,
            CURRENT_CITY: currAddr.CITY ?? null,
            CURRENT_AREA: currAddr.AREA ?? null,
            CURRENT_PINCODE: currAddr.PINCODE || '',
            CURRENT_ADDRESS: currAddr.ADDRESS || '',
            CURRENT_LANDMARK: currAddr.LANDMARK || '',

            // Flat Office Address fields (resolved to local master primary IDs)
            OFFICE_STATE: offAddr.STATE ?? null,
            OFFICE_DISTRICT: offAddr.DISTRICT ?? null,
            OFFICE_TALUKA: offAddr.TALUKA ?? null,
            OFFICE_CITY: offAddr.CITY ?? null,
            OFFICE_AREA: offAddr.AREA ?? null,
            OFFICE_PINCODE: offAddr.PINCODE || '',
            OFFICE_ADDRESS: offAddr.ADDRESS || '',
            OFFICE_LANDMARK: offAddr.LANDMARK || '',

            SIGN_IMAGE: signImg,
            KYC_IMAGES: kycImages,
            NOMINEES: mappedNominees
        }

        if (customerData) {
            res.send({
                "code": 200,
                "message": "fetched",
                "original_data": customerData,
                "data": res_body
            })
        } else {
            res.send({
                "code": 404,
                "message": "no customer"
            })
        }


        // {
        //     "Customer Details": {
        //         "CHANGEDATE": "31-01-2024 00:00:00",
        //         "CUSTUIN": "111111111111",
        //         "RISKCAT": "1",
        //         "ENTRYUSER": "LIST",
        //         "FIRSTNAME": "P",
        //         "ENTRYDATE": "31-01-2024 00:00:00",
        //         "FATHERLNM": "KULKARNI",
        //         "MIDDLENAME": "A",
        //         "REC_ID": "634136",
        //         "REG_MOBILENO": "9764074605",
        //         "INTROBRANCH": "101",
        //         "FATHERFNM": "A",
        //         "LASTNAME": "KULKARNI",
        //         "IDTPROOFIDNO": "BHAPG1234Q",
        //         "GOVAUTH_SCRNG": "Y",
        //         "SHORTNAME": "KULK_PA",
        //         "PROOFDETAILSID": "1",
        //         "CUSTCDOLDSTYL": "KPA0000005",
        //         "TDSAPPLICABLE": "Y",
        //         "ENTRYSTATUS": "F",
        //         "MINOR": "N",
        //         "BIRTHDATE": "16-10-1991 00:00:00",
        //         "TYPEOFCUSTOMER": "1",
        //         "FATHERMNM": "G",
        //         "CREATEDDATE": "31-01-2024 01:24:30",
        //         "CUSTOMERID": "0000103962",
        //         "OCCUPATIONID": "1",
        //         "SCN_NO": "1103396",
        //         "MARITALSTATUS": "M",
        //         "BRNCODE": "101",
        //         "MOTHERFNAME": "A",
        //         "GENDER": "F",
        //         "IDTPROOFID": "1",
        //         "KYCSRNO": "7228",
        //         "AUTHDATE": "31-01-2024 01:24:30",
        //         "PEP_CUST": "Y",
        //         "AUTHUSER": "LIST",
        //         "TEMPCUSTID": "85295",
        //         "INTRODUCTIONMODE": "1",
        //         "ADDPROOFIDNO": "1111",
        //         "FATHERSPOUSE": "S",
        //         "INTRODATE": "31-01-2024 00:00:00",
        //         "CREATEDFOR": "A",
        //         "MOTHERMNAME": "A",
        //         "INTROVERIFIEDBY": "LIST",
        //         "BANKCODE": "1",
        //         "FREEZCUST": "N",
        //         "CHANGENO": "1",
        //         "STAFF": "N",
        //         "PANNO": "BHAPG1234Q",
        //         "TITLE": "MRS",
        //         "MOTHERLNAME": "KULKARNI"
        //     },
        //     "Address Details": [
        //         {
        //             "ENTRYSTATUS": "F",
        //             "CHANGEDATE": "31-01-2024 00:00:00",
        //             "ADDRESSTYPE": "P",
        //             "CITYSERVEYNO": "11",
        //             "CITYID": "1",
        //             "VERIFIEDDATE": "31-01-2024 00:00:00",
        //             "ENTRYUSER": "LIST",
        //             "ENTRYDATE": "31-01-2024 00:00:00",
        //             "DISTRICTID": "1",
        //             "PINCODE": "416416",
        //             "FLOORNO": "1",
        //             "REGIONID": "1",
        //             "CUSTOMERID": "0000103962",
        //             "REC_ID": "761639",
        //             "SCN_NO": "1785820",
        //             "BRNCODE": "101",
        //             "SEQUENCENO": "1",
        //             "AUTHDATE": "31-01-2024 01:24:29",
        //             "AUTHUSER": "LIST",
        //             "CREATEDBRANCH": "0",
        //             "VERIFIEDBY": "LIST",
        //             "TEMPCUSTID": "85295",
        //             "COUNTRYID": "1",
        //             "AREAID": "1",
        //             "FLATPLOTNO": "1",
        //             "LANDMARK": "aa",
        //             "BANKCODE": "1",
        //             "CHANGENO": "1",
        //             "ADDRESSLINE1": "aa",
        //             "STREETNAME": "aa",
        //             "STATEID": "17",
        //             "APARTMENTBUILDING": "aa",
        //             "TALUKAID": "1"
        //         }
        //     ],
        //     "Having individual account:": "Y",
        //     "KYC Details": {
        //         "KCC_AUTHDT": "31-01-2024 00:00:00",
        //         "KCD_IDPROOF": "1",
        //         "KCC_SRNO": "7228",
        //         "KCC_BRNSRNO": "6960",
        //         "KCD_ADDPROFF": "1",
        //         "KCC_DATE": "31-01-2024 00:00:00",
        //         "KCC_STATUS": "A",
        //         "KCC_ENTRYBY": "LIST",
        //         "KCC_NEXTVALIDATIONDT": "31-01-2034 00:00:00",
        //         "KCC_ENTRYDT": "31-01-2024 00:00:00",
        //         "KCC_CONFBY": "LIST",
        //         "KCD_IDIDNO": "BHAPG1234Q",
        //         "KCC_CONFDT": "2024-01-31 00:00:00",
        //         "KCC_CUSTID": "0000103962",
        //         "KCD_SRNO": "7228",
        //         "KYC_TYPE": "N",
        //         "KCC_AUTHBY": "LIST",
        //         "KCC_ENTINBRANCH": "101",
        //         "KCD_ADDIDNO": "1111"
        //     }
        // }
    } catch (error) {
        console.log(error);
        res.send({
            "code": 400,
            "error": error
        })
    }
}

exports.getInterestRateForAllAcc = async (req, res) => {
    try {
        let bankCode = req.query.bankCode || req.body.bankCode || 1;
        let branchCode = req.query.branchCode || req.body.branchCode || 1;
        let schemeCode = req.query.schemeCode || req.body.schemeCode;
        let staff = req.query.staff || req.body.staff || 'N';

        let years = req.query.years !== undefined ? req.query.years : (req.body.years !== undefined ? req.body.years : 0);
        let months = req.query.months !== undefined ? req.query.months : (req.body.months !== undefined ? req.body.months : 0);
        let days = req.query.days !== undefined ? req.query.days : (req.body.days !== undefined ? req.body.days : 0);
        let amount = req.query.amount !== undefined ? req.query.amount : (req.body.amount !== undefined ? req.body.amount : 0);

        let pigmiInstlFreq = req.query.pigmiInstlFreq ?? req.body.pigmiInstlFreq ?? '';
        let splct = req.query.splct ?? req.body.splct ?? '';
        let accSpecCtg = req.query.accSpecCtg ?? req.body.accSpecCtg ?? '';
        let discFreq = req.query.discFreq ?? req.body.discFreq ?? '';
        let guardianId = req.query.guardianId ?? req.body.guardianId ?? '';

        let rawDate = req.query.accOpenDt || req.query.date || req.body.accOpenDt || req.body.date;
        let accOpenDt;
        if (!rawDate) {
            const now = new Date();
            accOpenDt = `${now.getFullYear()}-${(now.getMonth() + 1).toString().padStart(2, '0')}-${now.getDate().toString().padStart(2, '0')}`;
        } else if (typeof rawDate === 'string' && rawDate.includes('-')) {
            const parts = rawDate.split('-');
            if (parts[0].length === 2 && parts[2].length === 4) {
                // DD-MM-YYYY -> YYYY-MM-DD
                accOpenDt = `${parts[2]}-${parts[1]}-${parts[0]}`;
            } else {
                accOpenDt = rawDate;
            }
        } else if (typeof rawDate === 'string' && rawDate.includes('/')) {
            const parts = rawDate.split('/');
            if (parts[0].length === 2 && parts[2].length === 4) {
                // DD/MM/YYYY -> YYYY-MM-DD
                accOpenDt = `${parts[2]}-${parts[1]}-${parts[0]}`;
            } else {
                accOpenDt = rawDate;
            }
        } else {
            accOpenDt = rawDate;
        }

        await ensureConnection();

        // Resolve internal branch ID to CBS Branch Code if needed
        let branchCBSCode = await getBranchFromCBS(branchCode);

        const routeConfig = config[mode].api.routes.find(r => r.name === 'getInterestRateForAllAcc')
            || { url: '/OnBoardCustomer/customer/getInterestRateForAllAcc' };

        const queryParams = new URLSearchParams({
            bankCode: String(Number(bankCode) || 1),
            branchCode: String(branchCBSCode || branchCode || 1),
            accOpenDt: String(accOpenDt),
            staff: staff ? String(staff) : 'N',
            years: String(years ?? 0),
            months: String(months ?? 0),
            days: String(days ?? 0),
            amount: String(amount ?? 0),
            pigmiInstlFreq: String(pigmiInstlFreq || ''),
            splct: String(splct || ''),
            accSpecCtg: String(accSpecCtg || ''),
            discFreq: String(discFreq || ''),
            guardianId: String(guardianId || ''),
            schemeCode: String(Number(schemeCode) || '')
        });

        let tokenurl = `${config[mode].api.host}:${config[mode].api.port}${routeConfig.url}?${queryParams.toString()}`;
        console.log("Fetching Interest Rate from URL:", tokenurl);

        let bearerKey = await getJWTToken();

        let configuration = {
            headers: {
                "Authorization": `Bearer ${bearerKey}`,
                "BankName": "LIST Software Pvt. Ltd",
                "BranchName": "Sangli",
                "UserName": "DemoUser",
                "CallerSystem": "Sys106"
            }
        };
        if (config[mode].api.isproxy) {
            configuration.proxy = proxy;
        }

        // Fetch interest rate from CBS with automatic token refresh on 401/403
        let response;
        try {
            response = await getRequest(tokenurl, configuration);
        } catch (requestErr) {
            if (requestErr.response && (requestErr.response.status === 401 || requestErr.response.status === 403)) {
                console.log("Token expired or unauthorized, regenerating fresh JWT token...");
                bearerKey = await generateToken();
                configuration.headers["Authorization"] = `Bearer ${bearerKey}`;
                response = await getRequest(tokenurl, configuration);
            } else {
                throw requestErr;
            }
        }

        console.log("Interest Rate API Response from CBS:", response);

        res.send({
            "code": 200,
            "data": response
        });

    } catch (error) {
        console.log(error);
        res.status(500).send({
            code: 500,
            message: "Error fetching interest rate",
            error: error.message
        });
    }
};
