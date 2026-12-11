const express = require('express');
const router = express.Router();


router
    .post('/login', require('../../services/userAccess/user').login)
    .post('/getUser', require('../../services/userAccess/user').getUser)
    .post('/getUserBranch', require('../../services/userAccess/user').getUserBranch)
    .post('/getUserRole', require('../../services/userAccess/user').getUserRole)
    .post('/resetPassword',require('../../services/userAccess/user').resetPassword)
    .get('/get-forgot-password-status', require('../../services/userAccess/user').getForgotPasswordStatus)
    .post('/get-forgot-password-status', require('../../services/userAccess/user').getForgotPasswordStatus)
    .post('/forgot-password/send-otp', require('../../services/userAccess/user').forgotPasswordSendOtp)
    .post('/forgot-password/verify-otp', require('../../services/userAccess/user').forgotPasswordVerifyOtp)
    .post('/forgot-password/reset', require('../../services/userAccess/user').forgotPasswordReset)

module.exports = router