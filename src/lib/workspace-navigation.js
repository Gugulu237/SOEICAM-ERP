import {moduleForPath} from '../server/domain/role-catalogue.js';
import {canRecordPurchaseOrders} from './purchase-workspace.js';
export function workspacePath(path,modules){
 if(path==='/team-workspaces'&&modules&&!modules.includes('employees')&&modules.includes('payroll'))return '/team-workspaces?section=payroll';
 if(path==='/manufacturing' && modules && !modules.includes('manufacturing') && modules.includes('quality'))return '/manufacturing?section=quality';
 return path;
}
export function permitsWorkspace(path,modules){const target=workspacePath(path,modules),module=moduleForPath(target);return !modules || !module || modules.includes(module);}
export function employeeReportPath(role,employee=''){const params=new URLSearchParams({section:'reports',role});if(employee)params.set('employee',employee);return '/team-workspaces?'+params;}

export function canOpenPurchasePath(role,employee,path){
 if(role==='admin')return true;
 if(!canRecordPurchaseOrders(role,employee))return false;
 const [rawPath,query]=path.split('?'),pathname=rawPath.replace(/\/+$/,''),params=new URLSearchParams(query);
 if(pathname!=='/purchases')return /^\/purchases\/[^/]+(?:\/receive)?$/.test(pathname);
 return (!params.has('section')||['orders','receiving'].includes(params.get('section')))&&(!params.has('compose')||['order','receive'].includes(params.get('compose')))&&!params.has('supplier')&&!params.has('supplier_tab');
}

// Saved module selections control visibility; the server authorizes operations.
export function hasWorkspaceGrant(role,path,modules,employee){
 const module=moduleForPath(path);
 if(module==='purchases'&&!canOpenPurchasePath(role,employee,path))return false;
 return !!role && Array.isArray(modules) && !!module && modules.includes(module);
}
