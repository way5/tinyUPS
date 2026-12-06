/**
 * Base REST API URLs.
 * In production, use a relative origin ('') so port-forwarding, reverse proxies,
 * and non-standard HTTP ports work seamlessly without hardcoding hostname/port.
 */
const isProd = process.env.NODE_ENV === 'production';
const $baseURL = isProd ? '' : 'http://localhost:8888';

const $restURL = {
    // index
    getCfgUrl: `${$baseURL}/getconfig`,
    sysSetCfgUrl: `${$baseURL}/setconfigsys`,
    snmpSetCfgUrl: `${$baseURL}/setconfigsnmp`,
    secSetCfgUrl: `${$baseURL}/setconfigsec`,
    updateUrl: `${$baseURL}/update`,
    getDashDataUrl: `${$baseURL}/getdashbrd`,
    tempChartUrl: `${$baseURL}/montmpr`,
    dataChartUrl: `${$baseURL}/monbdata`,
    infoGraphUrl: `${$baseURL}/infograph`,
    resetUrl: `${$baseURL}/reset`,
    genSerial: `${$baseURL}/genserial`,
    toggleCoolingUrl: `${$baseURL}/coolingctrl`,
    // login
    loginUrl: `${$baseURL}/login`,
    // common
    surveyUrl: `${$baseURL}/survey`,
    rebootURL: `${$baseURL}/reboot`,
    // setup
    setupUrl: `${$baseURL}/setup`,
    setupPageDataUrl: `${$baseURL}/setup-init`
};

export { $baseURL, $restURL };
