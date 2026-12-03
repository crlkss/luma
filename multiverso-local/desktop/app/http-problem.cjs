"use strict";

function problem(reason,status){
 const error=new Error(status?"Fuente HTTP: "+status:"Fuente HTTP: "+reason);
 error.reason=reason;
 error.httpStatus=status;
 if(reason==="invalid-format"||reason==="provider-restriction")error.incompatible=true;
 return error;
}
const labels={400:"bad-request",401:"authentication-required",403:"access-refused",404:"not-found",410:"gone",429:"rate-limited",416:"range-unsatisfiable"};
function statusError(status){return problem(labels[status]||"upstream-http",status);}

module.exports={problem,statusError};
