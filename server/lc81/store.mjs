import {memoRead,withCommittedReadMemo} from './read-memo.mjs';
import {orgLinksAdmin,referenceQuality,changeOrgLinks,ownOrgLinks,checkOrgLinksIntegrity,checkKnownShift} from './lc9-org-links.mjs';
import {bindingRecord,confirmIndependent,grantBindingView,checkGrantBindingIntegrity} from './lc9-grant-binding.mjs';
import {administrativeCapabilities,validAdministrativePolicy,validAdministrativeScope,accessRequests,requestAccess,changeAccessRequest,checkAccessRequestsIntegrity,canRequestAccessFor} from './lc9-access-requests.mjs';
import {additionalManagerAreaAllowed,nativeManagerAreaRole} from './lc9-manager-area.mjs';
import {managedTemplate,templateAllowsGrant,templateCatalog,createTemplate,saveTemplateDraft,templatePreview,publishTemplate,effectiveTemplateMenu,checkTemplateIntegrity} from './lc9-role-templates.mjs';
import {requireConsole,consoleView,changeConsoleAccount,revokeConsoleGrant,consoleJournal,aiSettings,changeAiSetting,checkConsoleIntegrity,canCreateConsoleLogin,recordIntegrationChange,dashboardSettings,assignDashboard} from './lc9-admin-console.mjs';
import {personOrganisation} from './lc9-person-org.mjs';
import {shiftRoleCode,safeShiftPolicy,chooseShiftBasis,recordShiftBasis,checkShiftGrantIntegrity} from './lc9-shift-grants.mjs';
import {personnelLinkCapabilities,personnelLinksView,changePersonnelLinks} from './lc9-personnel-links.mjs';
import {checkProductionReportingIntegrity} from './lc9-production-areas.mjs';
import {shiftWorkspaceGrants,shiftWorkspace} from './lc9-shift-workspace.mjs';
import {shiftPlanAccess,shiftPlanView,shiftPlanCreate,shiftPlanApprove} from './lc9-shift-plan-access.mjs';
import {shiftMatrixCandidates,shiftMatrixOptions,resolveShiftMatrixBatch} from './lc9-shift-matrix.mjs';
import {matrixTrainingCandidates,monthlyMatrixNeeds,monthlyMatrixTrainingContext,canPlanMonthly} from './lc9-training-planning.mjs';
// Isolated QA server. One protected, atomically replaced SQLite checkpoint
// containing the accepted v17 domain schema and private service tables.
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {fileURLToPath} from 'node:url';
import {pilotSql,atomicReplace,PilotError,PILOT_DOCUMENT_LIMIT} from '../lc74-store.mjs';
import {createDb,openDb,verifyDb,canonical,applyEvent,one,rows,uuid,tx,bytesOf,meta,isId,readSnapshot,MAX_DB} from '../../src/core/db.js';
import {createCleanLc9Schema,checkCleanLc9Schema,isCleanLc9} from '../../src/core/lc9-clean-schema.js';
import {hashPassword,verifyPassword,validHash,normalizeLogin,generatePassword,validPassword} from './credentials.mjs';
import {workspaceActions} from './workspace-access.mjs';
import {nativeNavigationPlan,dashboardAssignments,nativeScopedViews} from './lc9-navigation.mjs';
import {nativeMenusFor,nativeMenuCatalog,publishNativeMenu} from './lc9-native-menu-store.mjs';
import {roleDashboardOptions,roleDashboardView,roleDashboardEvidence,roleAnalyticsScope} from './lc9-role-dashboard.mjs';
import {leadershipSpec,leadershipPolicy,leadershipBasis,recordLeadershipGrant,checkLeadershipIntegrity} from './lc9-leadership-boundary.mjs';
import {leadershipManagement,changeLeadershipManagement,checkLeadershipTaskIntegrity,leadershipResultTaskAccess} from './lc9-leadership-management.mjs';
import {ROLE_PRESETS,LC9_FINANCE_PRESETS,rolePresetStatus,installMissingRolePresets,matchesApprovalRole} from './role-presets.mjs';
import {retiredTwiRole} from './retired-roles.mjs';
import {sharedLibrary,SHARED_LIBRARY_READS} from './shared-library.mjs';
import {currentSopRevision} from './sop-qr.mjs';
import {workplaceQrView,workplaceQrCatalog,requireWorkplaceDocument} from './workplace-qr.mjs';
import {workplaceWork,requireWorkplaceWork} from './workplace-work.mjs';
import {beginRemark,submitRemark,changeRemark,assignRemark,remarkPlanItems,remarkList,remarkDetail,remarkPhoto,remarkForTask,checkRemarkIntegrity} from './remarks.mjs';
import {PHOTO_STORAGE_KEY,PHOTO_STORAGE_FILES,externalRemarkPhotos,remarkPhotoRefs,readRemarkPhotoFile,persistRemarkPhoto,checkRemarkPhotoFiles,copyRemarkPhotoFiles,validateUploadedRemarkPhoto,migrateInlineRemarkPhotos} from './remark-photo-store.mjs';
import {REMARK_PHOTO_MAX,REMARK_PHOTO_TOTAL} from './remark-photo.mjs';
import {remarkRoutingAdmin,setRemarkRouting,checkRemarkRoutingIntegrity} from './remark-routing.mjs';
import {siteClock,normalizeZone,SITE_ZONE_KEY} from './site-clock.mjs';
import {changeOwnPassword,resetAccountPassword,renameAccount,grantStatus,endRole,endEmployment} from './admin-commands.mjs';
import {passwordChangeRequired,requirePasswordChange,checkTemporaryPasswordIntegrity} from './lc9-temporary-password.mjs';
import {READ_ACTIONS,readAuthorized,readManagerProjection,canImplementOwnTask,canChangeDirectory,canReadPersonnelCatalogAtUnit,canUseScopedEmploymentTransfer,receivingEmploymentGrant,canUseScopedTaskHandoff,canReadSopPhoto,canUseLibrary,canReadLibraryAtOperation,canUseTrainingResource,canConductAssignedPractical,bootstrapTrainingScope,canReadPersonCard,trainingAssignmentResource,matrixResource,sopApprovalGrant,taskResource,personWorkResource} from './read-policy.mjs';
import {REFERENCE_CREATE_TYPES,RESOURCE_TABLES,PERMISSIONS,DIRECTORIES,SITE_REFERENCE_TYPES,DIRECTORY_COMMANDS,DETAIL_ACTIONS,LIBRARY_COMMANDS,TRAINING_COMMANDS,MANAGER_PERMISSIONS,LC9_PERMISSIONS,LC9_MANAGER_PERMISSIONS} from './access-contract.mjs';
import {trainingOptions,resolveTrainingCreate,createTraining,changeTraining,trainingDetail,trainingSop,productionPlans,productionPlanApprovalDetail,productionPlanApprovalItems,productionOverview,createProductionPlan,approveProductionPlan,saveInstructionDraft,recordInstructionProtocol,recordAssessmentResult} from './training-commands.mjs';
import {matrixInfo,saveMatrix,retireMatrix,matrixDetail,suggestMatrix,matrixOverviewOptions,matrixOverview,matrixAssessmentHistory,profileOptions,professionProfile,saveProfessionProfile} from './matrix-commands.mjs';
import {matrixPeriods,matrixPeriodById,prepareMatrixPeriod,editMatrixPeriod,confirmMatrixPeriod,matrixPeriodRevisionPreview,reviseMatrixPeriod,matrixPeriodCorrectionPreview,correctMatrixPeriod,dueMatrixPeriods,prepareDueMatrixPeriods,checkMatrixPeriodIntegrity,matrixLayoutOptions,saveMatrixLayout,archiveMatrixLayout,applyMatrixLayout,checkMatrixLayoutIntegrity,matrixPeriodRuleOptions,changeMatrixPeriodRule} from './matrix-periods.mjs';
import {checkMatrixRuleIntegrity} from './matrix-rules.mjs';
import {scopedMatrix} from './matrix-scoped.mjs';
import {matrixCalendarView,changeMatrixCalendar,changeMatrixResponsible,ownMatrixPlanAvailable,matrixPlanItems,checkMatrixCycleIntegrity} from './matrix-cycle.mjs';
import {personCard} from './person-card.mjs';
import {familiarizationList,prepareFamiliarizationAck,confirmFamiliarization,setFamiliarizationDeadline,checkFamiliarizationIntegrity,familiarizationMetrics,familiarizationMetricId,familiarizationScopeOptions,changeFamiliarizationScope,linkFamiliarizationTraining,familiarizationCalendar,hasOwnFamiliarization} from './sop-familiarization.mjs';
import {calendarWorkspace,calendarOptions,calendarDetail,createSchedule,changeSchedule,scheduleView,centerOptions,centerWorkspace,metricEvidence} from './center-commands.mjs';
import {plannedPracticalOptions,submitPlannedPractical} from './lc9-practical-workflow.mjs';
import {roiOptions,roiView,roiDetail,roiFactQueue,createRoi,changeRoi,roiMeasureContext,measureRoi,roiTwiOptions,previewRoiTwi} from './roi-commands.mjs';
import {competencyOptions,competencyChange,competencyView,assessmentDetail} from './competency-commands.mjs';
import {mentorOptions,changeMentor,mentorView} from './mentor-commands.mjs';
import {instructorAnnualView,changeInstructorStatus,checkInstructorStatusIntegrity,annualWorkbook} from './lc9-annual-status.mjs';
import {mentorWorkspace} from './mentor-workspace.mjs';
import {developmentOptions,createDevelopment,developmentDetail,changeDevelopment,developmentFromMatrix,bankOptions,bankDetail,saveBank,developmentView} from './development-commands.mjs';
import {installMentorMethod,voidAudit,qualityDetail,taskOptions,createTask,taskDetail,changeTask,qualityView,taskReviewSubmitFields} from './quality-commands.mjs';
import {plannedAuditList,plannedAuditOptions,savePlannedAuditDraft,submitPlannedAudit} from './lc9-audit-workflow.mjs';
import {selfPlanOptions,createSelfPlan,listSelfPlans,selfPlanDetail,saveSelfDraft,submitSelfPlan,reviewSelf,setSelfReviewer,selfPlanVisibility} from './lc9-self-workflow.mjs';
import {requestDigest,getReceipt,addReceipt} from './library-receipts.mjs';
import {resolveLibraryContext,contextStamp,checkedLibrarySource,sourceForEditor,inspectLibraryText,saveLibrary,passportLibrary,finalizeLibrary,detailDescriptor,projectLibraryDetail,libraryReadAction,unboundLibraryContext} from './library-commands.mjs';
import {directoryPeople} from '../../src/modules/master-data/people-directory.js';
import {photoDescriptor,extractPhoto} from './sop-photo.mjs';
import {notificationsEnabled,notificationFeed,resolveNotification,readNotification,readAllNotifications,checkNotificationIntegrity} from './notifications.mjs';
import {domainEventWatermark,captureDomainNotices,checkDomainNoticeIntegrity} from './domain-notices.mjs';
import {ownSopReviewAvailable,sopReviewCalendar,sopReviewOwnerInfo,sopReviewHistory,assignSopReviewOwner,sopReviewStatus,checkSopReviewOwnerIntegrity,changeSopReviewCycle,linkSopReviewDraft} from './sop-review-owner.mjs';
import {pushDevices,registerPushDevice,revokePushDevice,queuePushTest,setPushPolicy,pushAdminStatus,pushNeedsRecovery,recoverPush,stalePushDevices,retireStalePushDevices,discoverPush,enqueuePush,pushReady,claimPush,recheckPush,releaseChangedPush,finishPush,checkPushIntegrity} from './web-push.mjs';
import {sendWebPush} from './web-push-transport.mjs';
import {sendSmtp} from './email-transport.mjs';
import {emailAdminStatus,setEmailPolicy,saveEmailContact,emailPreferences,saveEmailPreferences,queueEmailTest,discoverEmail,enqueueEmail,emailReady,emailNeedsRecovery,recoverEmail,claimEmail,recheckEmail,releaseEmail,finishEmail,checkEmailIntegrity,expediteEmailRetry} from './email-delivery.mjs';
import {backgroundEnabled,notificationPreferences,saveNotificationPreferences,saveReminderPolicy,discoverBackground,enqueueBackground,readyBackground,drainBackground,backgroundStatus,checkBackgroundIntegrity} from './notification-background.mjs';
import {approvalPlanItems,approvalList,approvalDetail,approvalBadge,prepareApprovalSubmit,submitApproval,prepareApprovalChange,changeApproval,approvalPreviewContext,inspectApprovalSource,approvalPreview,approvalPhoto,compareApprovalSnapshots,approvalImpactContext,saveApprovalImpact,preparePublicationSchedule,schedulePublication,cancelPublication,duePublications,prepareScheduledPublication,executeScheduledPublication,blockDuePublication,checkApprovalIntegrity,notifySignerReplacement} from './sop-approval.mjs';
import {applyDirectoryCommand,directorySchema} from './directory-commands.mjs';
import {initialPersonnelOptions,createInitialEmployee} from './lc9-initial-person.mjs';
import {personnelView,employmentDetail,transferEmployment} from './personnel-commands.mjs';
import {taskOwnershipIntegrity} from '../../src/modules/training/task-ownership.js';
import {firstSetupState,firstSetupPending,setupPasswordChangeRequired,initializeFirstSetup,setupActor,setupSession,viewFirstSetup,previewFirstSetup,configureFirstSetup,finishFirstSetup,resetFirstSetupLogin,needsSetupLoginReceipt,confirmSetupLogin,protectLastAccessAdmin,ownerAccessAppointment,ownerAccessRevoke,checkFirstSetupIntegrity} from './lc9-first-setup.mjs';
import {ownerWorkAppointment,ownerWorkRevoke,ownerWorkReplace,checkOwnerWorkRoleIntegrity} from './lc9-owner-work-roles.mjs';
import {PORTAL_EFFECT_CODE} from './lc9-portal-effect-boundary.mjs';
import {receivingUnits,transferRequests,requestEmploymentTransfer,changeEmploymentRequest,checkTransferRequestsIntegrity} from './lc9-transfer-requests.mjs';
import {journalWorkspace,retrainingWorkspace,revisionReviewContext,inspectRevisionChange,publicRevisionReview,saveRevisionReview} from './training-registers.mjs';
import {canReadRollout,rolloutDetail,prepareRollout,inspectRolloutSources,saveRollout,prepareRolloutAcceptance,acceptRollout} from './operation-rollout.mjs';
import {sopEvaluationWorkspace,sopEvaluationOptions,sopEvaluationDetail,createSopEvaluation,installSopMethod,sopEvaluationsForRevision} from './sop-evaluation-commands.mjs';
import {importTypes,importAllowed,inspectDirectoryFile,parseDirectoryFile,planDirectoryImport,makeImportToken,checkImportToken} from './import-commands.mjs';
import {makeWholeWorkbook,parseWholeWorkbook,planWholeWorkbook,checkWholeScope} from './lc9-workbook-import.mjs';
import {assertImport,historyOptions,historyList,historyDetail,historyArchive,loadHistoryPlan,historyPreview,buildHistoryEvents,commitHistory} from './rc1-history.mjs';
import {subjectOptions,subjectReport,subjectWorkbook,frvReportDetail} from './subject-reports.mjs';
import {assistantOptions,assistantContext,assistantRequest,assistantRecords} from './assistant-commands.mjs';
import {formsCatalog,prepareForm,serializeForm,canExportForm,matrixSliceToken} from './form-commands.mjs';
import {refsForDb,checkContent,MAX_CONTENT,verifyDomainEvents,frvOriginSnapshot,inspectSource,validateRef} from '../../src/modules/library/domain.js';
export const ADMIN_ROLE='8c810000-0000-4000-8000-000000000001',MANAGER_ROLE='8c810000-0000-4000-8000-000000000002';
const SITE='8c810000-0000-4000-8000-000000000003';
const MAGIC=Buffer.from('LC81QA1\n'),MAX=24*1024*1024;
const schema=await fs.readFile(fileURLToPath(new URL('./security-schema.sql',import.meta.url)),'utf8');
const must=(ok,status,message)=>{if(!ok)throw new PilotError(status,message)};
const day=db=>siteClock(db).day;
const at=()=>new Date().toISOString();
const period=(r,d)=>!!r&&r.valid_from<=d&&(r.valid_to===null||r.valid_to>=d);
const keys=(o,k)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===k.length&&k.every(x=>Object.hasOwn(o,x));
const audit=(db,actor,action,target)=>db.run('INSERT INTO lc81_audit VALUES(?,?,?,?,?)',[uuid(),actor,action,target,at()]);
function domainCreate(db,type,payload,id=uuid()){
 applyEvent(db,{id:uuid(),entity_type:type,entity_id:id,operation:'create',expected_revision:0,payload,occurred_at:at()});return id;
}
const roleRow=(db,id)=>memoRead(db,'store.role',[id],()=>{const r=one(db,'SELECT id,code,name FROM business_role WHERE id=? AND archived=0',[id]);return retiredTwiRole(r)?null:r});
const activePerson=(db,id)=>memoRead(db,'store.person',[id],()=>one(db,'SELECT id,display_name FROM person WHERE id=? AND archived=0',[id]));
const rootUnit=(db,id)=>memoRead(db,'store.root',[id],()=>{
 const seen=new Set();
 while(isId(id)&&!seen.has(id)){seen.add(id);const r=one(db,'SELECT id,parent_id FROM org_unit WHERE id=? AND archived=0',[id]);if(!r)return null;if(r.parent_id===null)return r.id;id=r.parent_id}return null;
});
// Existing QA stores retain their original IDs; migration records explicit mappings.
const config=db=>memoRead(db,'store.config',[],()=>({
 site:one(db,"SELECT value FROM lc81_meta WHERE key='site_id'")?.value||SITE,
 admin:one(db,"SELECT value FROM lc81_meta WHERE key='admin_role_id'")?.value||ADMIN_ROLE,
 manager:one(db,"SELECT value FROM lc81_meta WHERE key='manager_role_id'")?.value||MANAGER_ROLE
}));
const employment=(db,id,d)=>memoRead(db,'store.employment',[id,d],()=>rows(db,'SELECT id,unit_id,valid_from,valid_to FROM person_assignment WHERE person_id=?',[id]).filter(r=>period(r,d)&&rootUnit(db,r.unit_id)===config(db).site));
function account(db,id){
 const a=one(db,'SELECT * FROM lc81_account WHERE id=?',[id]);
 if(!a||a.state!=='active')return null;
 if(a.bootstrap===1)return !firstSetupState(db)&&roleRow(db,config(db).admin)?a:null;
 return activePerson(db,a.person_id)&&employment(db,a.person_id,day(db)).length===1?a:null;
}
function requireAdmin(db,id,revision=undefined){const a=account(db,id);must(a?.bootstrap===1,403,'Требуются полномочия администратора');must(revision===undefined||a.credential_revision===revision,401,'Сеанс завершён');return a}
function sanitized(db,a){
 const p=a.person_id&&activePerson(db,a.person_id);
 return {id:a.id,person_id:a.person_id,login:a.login,state:a.state,display_name:p?.display_name||(a.bootstrap===1?'Администратор':'Сотрудник недоступен'),admin:a.bootstrap===1,credential_revision:a.credential_revision,permissions:a.state==='active'&&account(db,a.id)?permissionsFor(db,a):[]};
}
// A change in effective grants is significant even when their permission
// union stays the same (e.g. one of two units is revoked). The scope epoch
// includes changes to organizational/assigned resource relationships.
function sessionView(db,a,withWorkspace=true){
 // No working permission or projection before changing an issued secret.
 if(passwordChangeRequired(db,a.id)||setupPasswordChangeRequired(db,a.id))return {id:a.id,person_id:a.person_id,login:a.login,state:a.state,display_name:activePerson(db,a.person_id)?.display_name||'Сотрудник',admin:false,credential_revision:a.credential_revision,permissions:[],workspace_actions:[],lc9_menu:null,lc9:true,lc9_admin:{access:false,reference:false,request:false},notifications_enabled:false,password_change_required:true,access_stamp:'lc9-password:'+a.credential_revision};
 const view=sanitized(db,a);view.lc9=!!firstSetupState(db);
 if(firstSetupPending(db))view.first_setup='verification';
 const lc9_admin=administrativeCapabilities(db,lc9AdminContext(db,a));
 view.lc9_admin=lc9_admin;
 if(!withWorkspace)return view;
 const d=day(db),sec=security(db,a.id),effective=sec.grants.filter(g=>grantStatus(db,g,d,config(db).site)==='effective').sort((x,y)=>x.id.localeCompare(y.id)).map(g=>[g.id,g.assignment_id,g.employment_id,g.policy_revision,g.scope,g.valid_from,g.valid_to]);
 const restricted=effective.some(g=>g[4].kind!=='unit_tree'||g[4].unit_id!==config(db).site);
 const assigned=effective.some(g=>g[4].kind==='assigned');
 const shiftWork=effective.some(g=>g[4].kind==='shift')&&view.permissions.includes('lc9.shift.read');
 const types=restricted?['org_unit','person_assignment','person','operation','role_assignment',...(assigned?['training_assignment','action_item','schedule_event']:[])]:a.person_id?['org_unit','operation']:[];
 if(shiftWork)types.push('training_assignment','training_session','training_verification','action_item','action_verification','schedule_event','assessment_session','admission_decision','role_requirement','skill','document','competency_matrix');
 if(view.permissions.includes('sop.approval.twi'))types.push('role_assignment','person_assignment','business_role');
 const epoch=types.length?one(db,'SELECT count(*) n FROM change_event WHERE entity_type IN ('+types.map(()=>'?').join(',')+')',types).n:0;
 const currentEmployment=a.person_id?employment(db,a.person_id,d)[0]?.id??null:null;
 const access=trainingAccess(db,a,d),work=workspaceActions(db,access,a.bootstrap===1),approval=approvalAccess(db,a,d);
 if(isCleanLc9(db)){
  const choices=roleDashboardOptions(db,lc9AdminContext(db,a)).choices;
  view.role_dashboards=choices.map(({units,...choice})=>choice);
  const pos=work.indexOf('mentoring.view'),roster=choices.some(x=>x.instructors);
  if(pos>=0&&!roster)work.splice(pos,1);
  if(pos<0&&roster)work.push('mentoring.view');
  if(choices.some(x=>x.leadership))work.push('lc9.leadership.read');
 }
 const shiftChoices=shiftWork?shiftWorkspaceGrants(db,lc9AdminContext(db,a)):[];
 if(shiftChoices.length)work.push('lc9.shift.read');
 if(lc9_admin.request)work.push('lc9.access.request');
 if(lc9_admin.access)work.push('lc9.access.manage','lc9.admin.overview','lc9.admin.accounts','lc9.admin.integrations','lc9.admin.journal');
 if(!work.includes('plan.read')&&sopPersonalPlanAvailable(db,approval,access))work.push('plan.read');
 const shared=accountLibrary(db,a,d);
 const approvalWorkspace=shared.authoring||work.includes('sop.read_history')||view.permissions.some(k=>k.startsWith('sop.approval.'));
 const workspace_actions=[...new Set([...work,...shared.workspaces,...(a.person_id?['remarks.read',...(!isCleanLc9(db)||approvalWorkspace?['sop.approvals']:[])]:[])])].sort();
 const effectiveIds=new Set(effective.map(g=>g[0]));
 const liveGrants=sec.grants.filter(g=>effectiveIds.has(g.id));
 const lc9_menu=effectiveTemplateMenu(db,liveGrants,sec.policies,workspace_actions);
 if(isCleanLc9(db)){
  const grants=liveGrants.map(g=>({id:g.id,code:roleRow(db,g.role_id)?.code??'',scope:g.scope.kind}));
  const roleMenus=nativeMenusFor(db,grants.map(g=>g.code));
  const nav=nativeNavigationPlan({grants,available:workspace_actions,permissions:view.permissions,dashboardChoices:view.role_dashboards,shiftChoices,admin:view.admin,menu:lc9_menu,roleMenus});
  const settings=dashboardSettings(db,a.id),assignments=dashboardAssignments(nav.contexts,settings),scoped_views=nativeScopedViews(nav,assignments,roleMenus,lc9_menu||[]);
  for(const x of scoped_views){
   workspace_actions.push(x.action);
   const item={action:x.action,group:x.group||'Рабочие разделы',place:x.place};
   const published=roleMenus[assignments[x.base]?.profile],at=published?.findIndex(v=>v.action===x.action)??-1;
   if(at<0){nav.menu.push(item);continue}
   const previous=published.slice(0,at).reverse().find(v=>nav.menu.some(m=>m.action===v.action));
   const next=published.slice(at+1).find(v=>nav.menu.some(m=>m.action===v.action));
   if(previous)nav.menu.splice(nav.menu.findIndex(m=>m.action===previous.action)+1,0,item);
   else if(next)nav.menu.splice(nav.menu.findIndex(m=>m.action===next.action),0,item);
   else nav.menu.push(item);
  }
  for(const context of nav.contexts)for(const x of scoped_views)if(context.start===x.base&&assignments[x.base]?.areas.includes(context.grant_id))context.actions.push(x.action);
  workspace_actions.sort();
  view.lc9_navigation={...nav,scoped_views,dashboard_settings:settings,dashboard_assignments:assignments};
 }
 const stamp=createHash('sha256').update(JSON.stringify([a.id,a.credential_revision,d,view.permissions,effective,epoch,currentEmployment,lc9_menu,...(view.lc9_navigation?[view.lc9_navigation]:[]),view.first_setup??null,view.role_dashboards?.filter(x=>x.leadership).map(x=>[x.grant_id,x.scope_revision])??[]])).digest('hex');
 return {...view,notifications_enabled:!firstSetupPending(db)&&notificationsEnabled()&&!!approval.personId,workspace_actions,lc9_menu,access_stamp:stamp};
}
function auditView(db){return rows(db,"SELECT a.id,a.actor_account_id,a.action,a.target_id,a.occurred_at,m.value reason FROM lc81_audit a LEFT JOIN lc81_meta m ON m.key='reason:'||a.target_id ORDER BY a.occurred_at DESC,a.id LIMIT 100")}
// A synchronous read may perform hundreds of decisions for one account.
 // Memoize the trusted policy inputs only inside that read, never inside a
 // write transaction and never across a committed change or a new request.
const readSecurityMemo=new WeakMap();
function security(db,accountId){
 const memo=readSecurityMemo.get(db);
 if(memo?.has(accountId))return memo.get(accountId);
 const value=loadSecurity(db,accountId);
 memo?.set(accountId,value);return value;
}
function lc9AdminContext(db,a){
 const cfg=config(db),clock=siteClock(db);
 return {accountId:a.id,personId:a.person_id,bootstrap:a.bootstrap===1,site:cfg.site,protectedRoles:[cfg.admin,cfg.manager],day:clock.day,at:clock.at,security:security(db,a.id),audit:(action,target)=>audit(db,a.id,action,target)};
}
// Separate personal task capability: one live self grant covers all four
// actions and the exact proposed owner. Management never issues this grant.
function leadershipManagementContext(db,a){
 const c=lc9AdminContext(db,a),clock=siteClock(db);
 return {...c,offsetMinutes:clock.offset_minutes,recipientAllowed:(person,id,resource)=>{
  const raw=one(db,"SELECT id FROM lc81_account WHERE person_id=? AND bootstrap=0 AND state='active'",[person]),other=raw&&account(db,raw.id);
  if(!other||resource?.self!==person)return false;
  const sec=security(db,other.id),needed=['task.read','task.detail','task.start','task.implement_own','plan.read','calendar.read'];
  return sec.grants.filter(g=>g.scope.kind==='self'&&grantStatus(db,g,c.day,c.site)==='effective').some(g=>needed.every(k=>canUseTrainingResource(db,{...sec,grants:[g]},other.id,k,id,c.day,resource)));
 },resultReviewerAllowed:(person,id,resource)=>{
  const raw=one(db,"SELECT id FROM lc81_account WHERE person_id=? AND bootstrap=0 AND state='active'",[person]),other=raw&&account(db,raw.id);
  if(!other||passwordChangeRequired(db,other.id)||setupPasswordChangeRequired(db,other.id))return false;
  const sec=security(db,other.id),own=personWorkResource(db,[person],c.day);
  return !!own&&['task.read','task.detail','task.verify'].every(k=>canUseTrainingResource(db,sec,other.id,k,id,c.day,resource))&&canUseTrainingResource(db,sec,other.id,'plan.read',person,c.day,{...own,self:person,assigned:[person]});
 }};
}
function loadSecurity(db,accountId){
 const a=account(db,accountId);if(!a||a.bootstrap===1)return {accounts:[],policies:[],grants:[]};
 const emp=employment(db,a.person_id,day(db))[0];
 const policies=rows(db,'SELECT * FROM lc81_policy').map(({role_id,revision,permissions_json})=>({role_id,revision,permissions:JSON.parse(permissions_json)}));
 const grants=rows(db,"SELECT * FROM lc81_grant WHERE account_id=? AND state='active'",[a.id]).flatMap(raw=>{
  const g={...raw,scope:JSON.parse(raw.scope_json)},s=g.scope;
  if(!roleRow(db,g.role_id))return [];
  if(s.kind==='unit_tree'&&rootUnit(db,s.unit_id)!==rootUnit(db,emp.unit_id))return [];
  if(s.kind==='shift'||shiftRoleCode(db,g.role_id)||leadershipSpec(roleRow(db,g.role_id).code)||roleRow(db,g.role_id).code===PORTAL_EFFECT_CODE||LC9_FINANCE_PRESETS.some(p=>p.code===roleRow(db,g.role_id).code)||nativeManagerAreaRole(db,roleRow(db,g.role_id).code))return grantStatus(db,g,day(db),config(db).site)==='effective'?[g]:[];
  if(bindingRecord(db,g.id))return grantStatus(db,g,day(db),config(db).site)==='effective'?[g]:[];
  return g.employment_id===emp.id?[g]:[];
 });
 return {accounts:[a],policies,grants};
}
function leadershipTaskDecision(db,a,id,d){
 return a.bootstrap===1?null:memoRead(db,'store.leadershipResultTask',[a.id,a.credential_revision,d,id],()=>leadershipResultTaskAccess(db,lc9AdminContext(db,a),id));
}
function readFor(db,a,action,id,d){
 const load=()=>{
  const scoped=action==='task.read'&&leadershipTaskDecision(db,a,id,d);
  if(scoped){
   if(['owner','leader-reviewer'].includes(scoped.role))return {data:scoped.data};
   if(scoped.role!=='ordinary-reviewer')return null;
  }
  return a.bootstrap===1?readManagerProjection(db,config(db).site,action,id,d):readAuthorized(db,security(db,a.id),a.id,action,id,d);
 };
 // These small, fixed projections are repeatedly used for labels and links.
 // Clone to prevent one consumer modifying a cached authorization projection.
 if(['person.read_basic','person.read_directory','operation.read','task.read','calendar.read','training.read'].includes(action))return structuredClone(memoRead(db,'store.read',[a.id,a.credential_revision,d,action,id],load));
 return load();
}
function directoryAllowed(db,a,action,anchorAction,id,d){
 return DIRECTORY_COMMANDS.includes(action)&&(a.bootstrap===1?!!readManagerProjection(db,config(db).site,anchorAction,id,d):canChangeDirectory(db,security(db,a.id),a.id,action,anchorAction,id,d));
}
function initialPersonnelAccess(db,a,d){
 const cfg=config(db);
 return {accountId:a.id,site:cfg.site,day:d,at:at(),read:(action,id)=>readFor(db,a,action,id,d),allows:(action,anchor,id)=>directoryAllowed(db,a,action,anchor,id,d),audit:(action,target)=>audit(db,a.id,action,target),
  catalogAllowed:(action,unit)=>a.bootstrap===1?directoryAllowed(db,a,'person.create','org.read',unit,d):canReadPersonnelCatalogAtUnit(db,security(db,a.id),a.id,action,unit,d)};
}
function directoryView(db,a,action,data,d){
 const type=Object.keys(DIRECTORIES).find(t=>DIRECTORIES[t].read===action);
 if(!type)return data;
 const def=DIRECTORIES[type];
 return {...data,can_update:directoryAllowed(db,a,def.update,action,data.id,d),can_archive:!!def.archive&&directoryAllowed(db,a,def.archive,action,data.id,d)};
}
function photoAllowed(db,a,id,d){return !!sharedLibrary(db,a,config(db).site,d).read('sop.read_steps',id)||!!readFor(db,a,'sop.read_steps',id,d)&&(a.bootstrap===1||canReadSopPhoto(db,security(db,a.id),a.id,id,d))}
function workplaceAccess(db,a,d){
 const v=libraryAccess(db,a,d),site=config(db).site;
 return {read:v.read,directory:(action,id)=>readFor(db,a,action,id,d),siteRead:(action,id)=>readManagerProjection(db,site,action,id,d)};
}
// Optional QR context never grants authority. Recheck in the same mutation.
function checkWorkplaceWrite(db,account,a,place,type,id,{current=false}={}){
 if(place===null)return;
 const item=requireWorkplaceWork(db,workplaceAccess(db,account,a.day),a,place,type,id);
 if(current)must(item.current,409,'Редакция обучения не является действующей. Требуется штатный пересмотр назначения.');
}
function remarkIntakeEligible(db,a,unit,d){
 if(!a?.person_id||a.bootstrap===1||!isCleanLc9(db)||passwordChangeRequired(db,a.id)||setupPasswordChangeRequired(db,a.id))return false;
 const sec=security(db,a.id),resource={data:{},self:null,units:[unit],assigned:[]};
 // Only an actual live trainer or unit-head grant covering this unit.
 // Do not infer the role from task permissions or merge scopes.
 return sec.grants.some(g=>g.scope.kind==='unit_tree'&&['LC81_TWI_INTERNAL_TRAINER','LC81_TWI_UNIT_HEAD'].includes(roleRow(db,g.role_id)?.code)&&grantStatus(db,g,d,config(db).site)==='effective'&&(()=>{
  const scoped={...sec,grants:[g]};
  return !!readAuthorized(db,scoped,a.id,'org.read',unit,d)&&['task.create','task.read'].every(k=>canUseTrainingResource(db,scoped,a.id,k,unit,d,resource));
 })());
}
function remarkReviewerAccess(db,id,d){
 const a=account(db,id);if(!a?.person_id||a.bootstrap===1||isCleanLc9(db)&&(passwordChangeRequired(db,a.id)||setupPasswordChangeRequired(db,a.id)))return null;
 const e=employment(db,a.person_id,d)[0];
 return {...trainingAccess(db,a,d),employmentId:e.id,employmentUnit:e.unit_id,intakeEligible:unit=>remarkIntakeEligible(db,a,unit,d)};
}
function remarkAccess(db,a,d){
 const t=trainingAccess(db,a,d),e=a.person_id?employment(db,a.person_id,d)[0]:null;
 return {...t,employmentId:e?.id??null,employmentUnit:e?.unit_id??null,workplace:workplaceAccess(db,a,d),accessFor:id=>remarkReviewerAccess(db,id,d),intakeEligible:unit=>remarkIntakeEligible(db,a,unit,d)};
}
function remarkAdminAccess(db,a){
 const clock=siteClock(db),site=config(db).site;
 return {accountId:a.id,at:clock.at,day:clock.day,siteRead:(action,id)=>readManagerProjection(db,site,action,id,clock.day),accessFor:id=>remarkReviewerAccess(db,id,clock.day),audit:(action,target)=>audit(db,a.id,action,target)};
}
// CLEAN-4D2C2: publication reading is the account floor, authoring is
// not. Native shared authoring requires the exact, live SOP_AUTHOR preset
// and its self grant. Scoped library commands remain independently checked
// by read-policy, without merging actions and scope from different grants.
const nativeAuthorPreset=ROLE_PRESETS.find(p=>p.key==='sop_author');
function nativeLibraryRights(db,a,d){
 return memoRead(db,'store.nativeLibraryRights',[a.id,d],()=>{
  const sec=security(db,a.id),live=sec.grants.flatMap(g=>{
   const p=sec.policies.find(p=>p.role_id===g.role_id&&p.revision===g.policy_revision);
   return p&&grantStatus(db,g,d,config(db).site)==='effective'?[{g,p}]:[];
  });
  const authoring=live.some(({g,p})=>g.scope.kind==='self'&&roleRow(db,g.role_id)?.code===nativeAuthorPreset.code&&p.permissions.length===nativeAuthorPreset.permissions.length&&nativeAuthorPreset.permissions.every(k=>p.permissions.includes(k)));
  const prepare=kind=>authoring||live.some(({p})=>[libraryReadAction(kind),'operation.read',kind+'.create'].every(k=>p.permissions.includes(k)));
  return {authoring,sop:prepare('sop'),frv:prepare('frv')};
 });
}
function accountLibrary(db,a,d){
 return sharedLibrary(db,a,config(db).site,d,{authoring:!isCleanLc9(db)||nativeLibraryRights(db,a,d).authoring});
}
function libraryAccess(db,a,d){
 const shared=accountLibrary(db,a,d);
 const fullAllows=(action,anchor,id)=>(LIBRARY_COMMANDS.includes(action)||DETAIL_ACTIONS.includes(action))&&!!readFor(db,a,anchor,id,d)&&(a.bootstrap===1?action!=='frv.finalize':canUseLibrary(db,security(db,a.id),a.id,action,anchor,id,d));
 const read=(action,id)=>readFor(db,a,action,id,d)||shared.read(action,id);
 return {read,fullAllows,allows:(action,anchor,id)=>action==='sop.read_public'?anchor==='sop.read_effective'&&!!read(anchor,id):fullAllows(action,anchor,id)||shared.allows(action,anchor,id),readScope:(kind,id)=>shared.readScope(kind,id)||(a.bootstrap===1?!!readManagerProjection(db,config(db).site,'operation.read',id,d):canReadLibraryAtOperation(db,security(db,a.id),a.id,kind,id,d)),permissions:[...new Set([...permissionsFor(db,a),...shared.reads])]};
}
function approvalAccess(db,a,d){
 const v=libraryAccess(db,a,d),site=config(db).site,clock=siteClock(db);
 const shared=accountLibrary(db,a,d);
 const local=x=>!!x?.person_id&&x.bootstrap!==1&&rootUnit(db,employment(db,x.person_id,d)[0]?.unit_id)===site;
 const siteRead=id=>local(a)&&!!readManagerProjection(db,site,'sop.read_history',id,d);
 const eligible=(stage,id,operation)=>{
  const other=account(db,id);if(!local(other))return null;
  const roleKey={safety:'safety_head',engineering:'chief_engineer',twi:'internal_trainer',director:'director'}[stage];
  const sec=security(db,id),cfg=config(db);
  const scoped={...sec,grants:sec.grants.filter(g=>g.role_id!==cfg.manager&&g.role_id!==cfg.admin&&(!roleKey||matchesApprovalRole(roleKey,roleRow(db,g.role_id)||{})))};
  const permission='sop.approval.'+stage,grant=sopApprovalGrant(db,scoped,id,permission,operation,d);if(!grant)return null;
  // The explicit live role and scoped grant above authorize SOP review.
  // Legacy instructor/trainer documents do not confer or revoke that right.
  return {account_id:id,person_id:other.person_id,name:activePerson(db,other.person_id).display_name,role:roleRow(db,grant.roleId).name,grant_id:grant.grantId,role_id:grant.roleId,policy_revision:grant.policyRevision,credential_id:null,appointment_id:null};
 };
 return {accountId:a.id,personId:local(a)?a.person_id:null,name:a.person_id?activePerson(db,a.person_id)?.display_name:'',credentialRevision:a.credential_revision,day:clock.day,at:clock.at,zone:clock.zone,clockConfigured:clock.configured,
  siteRead,legacySubmittedAccess:!isCleanLc9(db),history:id=>siteRead(id)&&!!readFor(db,a,'sop.read_history',id,d),
  effective:id=>local(a)&&!!v.read('sop.read_effective',id),reviewTitle:id=>local(a)?v.read('sop.read_effective',id)?.data.title??null:null,
  employmentFor:id=>{const e=employment(db,id,d);return activePerson(db,id)&&e.length===1?e[0].id:null},
  accountFor:id=>{const q=one(db,'SELECT id FROM lc81_account WHERE person_id=?',[id]),v=q&&account(db,q.id);return local(v)?v.id:null},
  coordinate:id=>siteRead(id)&&(shared.ownsSop(id)||v.fullAllows('sop.edit_draft','sop.read_history',id)),draftEditor:(id,operation)=>siteRead(id)&&v.permissions.includes('sop.read_history')&&!!v.read('operation.read',operation)&&!!v.read('sop.read_history',id)&&v.allows('sop.edit_draft','sop.read_history',id),eligible,remarkActor:id=>remarkReviewerAccess(db,id,d),impactActor:id=>memoRead(db,'store.impactActor',[id,d],()=>{const other=account(db,id);return local(other)?trainingAccess(db,other,d):null}),audit:(action,target)=>audit(db,a.id,action,target)};
}
// Narrow approvers may open ONLY their own derived SOP plan. This does not
// grant calendar.read, training.read, or access to anyone else's plan.
function sopPersonalPlanAvailable(db,approval,access){
 if(!approval.personId)return false;
 // A live specialised leadership/shift grant permits only the personal shell.
 // It does not imply any generic task, training or calendar entitlement.
 if(isCleanLc9(db)&&access.permissions.some(k=>['lc9.shift.read','lc9.leadership.read'].includes(k)))return true;
 if(access.permissions.some(k=>['sop.approval.safety','sop.approval.engineering','sop.approval.twi','sop.approval.director','sop.approval.publish'].includes(k))||hasOwnFamiliarization(db,approval))return true;
 if(ownSopReviewAvailable(db,approval)||ownMatrixPlanAvailable(db,access))return true;
 return !!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='lc83_sop_round'")&&rows(db,'SELECT DISTINCT revision_id FROM lc83_sop_round WHERE submitted_account_id=?',[approval.accountId]).some(x=>approval.siteRead(x.revision_id)&&(approval.legacySubmittedAccess||approval.coordinate(x.revision_id)||approval.history(x.revision_id)));
}
const planDate=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
// A revision and its historical FRV source are independently protected.
// The shared final-study floor does not disclose previously replaced sources.
function readableFrvOrigin(db,v,id){
 if(!isId(id)||!(v.read('sop.read_history',id)||v.read('sop.read_effective',id)))return null;
 const x=frvOriginSnapshot(db,id);
 if(!x||!v.read('frv.read',x.study_id)||!v.allows('frv.read_summary','frv.read',x.study_id))return null;
 if(!x.current&&!v.fullAllows('frv.read_summary','frv.read',x.study_id)&&!v.allows('frv.edit_draft','frv.read',x.study_id))return null;
 return x;
}
const publicFrvOrigin=({study_id,title,state,created_at,current})=>({study_id,title,state,created_at,current});
// Start with real, server-authorized choices even on a newly initialized site.
function libraryOptions(db,a,kind,d){
 const access=libraryAccess(db,a,d);
 must(access.permissions.includes(libraryReadAction(kind)),404,'Раздел недоступен');
 const can_prepare=isCleanLc9(db)?nativeLibraryRights(db,a,d)[kind]:a.bootstrap===1||!!a.person_id;
 return {can_prepare,operations:rows(db,'SELECT id FROM operation WHERE archived=0 ORDER BY name').flatMap(({id})=>{
  const r=access.read('operation.read',id);
  return r&&access.readScope(kind,id)&&access.allows(kind+'.create','operation.read',id)?[{id,name:r.data.name,code:r.data.code}]:[];
 }),operation_units:rows(db,'SELECT id FROM org_unit WHERE archived=0 ORDER BY name').flatMap(({id})=>{
  const r=readFor(db,a,'org.read',id,d);
  return can_prepare&&r&&directoryAllowed(db,a,'operation.create','org.read',id,d)?[{id,name:r.data.name}]:[];
 }),day:d};
}
function libraryPeople(db,a,d){
 return directoryPeople(db,d).filter(p=>p.id===a.person_id||readFor(db,a,'person.read_directory',p.id,d)).map(({id,employee_code,display_name,position,unit})=>({id,employee_code,display_name,position,unit,roles:[]}));
}
// Presentation-only calendar filters, never a new record read surface.
// Each published context is one live grant with its own calendar permission.
function calendarFilterAccess(db,a,access){
 const c=lc9AdminContext(db,a),choices=[];
 for(const g of c.security.grants){
  if(g.scope?.kind!=='unit_tree'||grantStatus(db,g,c.day,c.site)!=='effective')continue;
  const policy=c.security.policies.find(p=>p.role_id===g.role_id&&p.revision===g.policy_revision);
  if(!policy?.permissions.includes('calendar.read'))continue;
  const exactSecurity={...c.security,grants:[g]},area=readAuthorized(db,exactSecurity,c.accountId,'org.read',g.scope.unit_id,c.day),role=roleRow(db,g.role_id);
  if(!area||!role)continue;
  choices.push({id:g.id,label:role.name+' · '+area.data.name,allows:(anchor,r)=>!!r&&canUseTrainingResource(db,exactSecurity,c.accountId,'calendar.read',anchor,c.day,r)});
 }
 const calendar_contexts=choices.map(({id,label})=>({id,label})).sort((a,b)=>a.label.localeCompare(b.label,'ru')||a.id.localeCompare(b.id));
 return {calendar_contexts,calendarFilter:(anchor,resource,people)=>({mine:!!access.personId&&people.includes(access.personId),contexts:choices.filter(g=>g.allows(anchor,resource)).map(g=>g.id).sort()})};
}
function trainingAccess(db,a,d){
 const clock=siteClock(db);d=clock.day;
 const scopedTask=id=>leadershipTaskDecision(db,a,id,d);
 const use=(action,id,resource,scope)=>{
  const task=action.startsWith('task.')&&scopedTask(id);
  if(task){
   if(!resource)return false;
   if(task.role==='owner')return ['task.read','task.detail','task.start','task.implement_own'].includes(action);
   if(task.role==='leader-reviewer')return ['task.read','task.detail'].includes(action);
   if(task.role!=='ordinary-reviewer'||!['task.read','task.detail','task.verify'].includes(action))return false;
  }
  return a.bootstrap===1?(scope?(READ_ACTIONS.includes(action)||DETAIL_ACTIONS.includes(action)):DETAIL_ACTIONS.includes(action))&&bootstrapTrainingScope(db,config(db).site,resource):canUseTrainingResource(db,security(db,a.id),a.id,action,id,d,resource);
 };
 return {accountId:a.id,personId:a.person_id,credentialRevision:a.credential_revision,lc9:!!firstSetupState(db),day:d,at:clock.at,clockConfigured:clock.configured,offsetMinutes:clock.offset_minutes,permissions:permissionsFor(db,a),
 leadershipResultAccess:scopedTask,
 read:(action,id)=>readFor(db,a,action,id,d),
 scope:(action,id,resource)=>use(action,id,resource,true),
 allows:(action,id,resource)=>use(action,id,resource,false),
 audit:(action,target)=>audit(db,a.id,action,target),
 assignedPractical:(id,on=d)=>a.bootstrap!==1&&canConductAssignedPractical(db,security(db,a.id),a.id,id,d,on),
 transferAllowed:(id,unit,extras=[])=>a.bootstrap!==1&&canUseScopedEmploymentTransfer(db,security(db,a.id),a.id,id,unit,d,extras),
 receivingGrant:(unit,extras=[],grantId=null)=>a.bootstrap!==1?receivingEmploymentGrant(db,security(db,a.id),a.id,unit,d,extras,grantId):null,
 handoffAllowed:(id,resource)=>a.bootstrap!==1&&canUseScopedTaskHandoff(db,security(db,a.id),a.id,id,d,resource),
 taskRecipientAllowed:(person,id,resource)=>{
  const raw=one(db,"SELECT id FROM lc81_account WHERE person_id=? AND bootstrap=0 AND state='active'",[person]),other=raw&&account(db,raw.id);
  return !!other&&resource?.self===person&&['task.read','task.detail','task.implement_own','plan.read'].every(k=>canUseTrainingResource(db,security(db,other.id),other.id,k,id,d,resource));
 },
 personAccess:id=>{const raw=one(db,"SELECT id FROM lc81_account WHERE person_id=? AND bootstrap=0 AND state='active'",[id]),other=raw&&account(db,raw.id);return other?trainingAccess(db,other,d):null},
 actorAccess:(id,revision)=>{const other=account(db,id);return other&&other.credential_revision===revision?trainingAccess(db,other,d):null},
 shiftActorAccess:(id,revision,grantId)=>{const other=account(db,id);return other&&other.credential_revision===revision?shiftPlanAccess(db,lc9AdminContext(db,other),trainingAccess(db,other,d),grantId):null}};
}
function assistantAccess(db,a,d){
 const shared=accountLibrary(db,a,d);
 return {...trainingAccess(db,a,d),sharedRead:(action,id)=>shared.read(action,id),familiarizationMetrics:scope=>familiarizationMetrics(db,approvalAccess(db,a,d),scope)};
}
function cardAllowed(db,a,id,d){
 return a.bootstrap===1?!!readManagerProjection(db,config(db).site,'person.read_basic',id,d):canReadPersonCard(db,security(db,a.id),a.id,id,d);
}
function documentLinks(db,a,id,kinds){
 return kinds.filter(k=>canExportForm(db,a,k,id));
}
function projectView(db,a,action,data,d){
 if(action==='person.read_basic'||action==='person.read_directory'){
  const view=directoryView(db,a,action,data,d);
  if(action==='person.read_directory'&&permissionsFor(db,a).includes('lc9.access.request')&&canRequestAccessFor(db,lc9AdminContext(db,a),data.id))view.can_request_access=true;
  return cardAllowed(db,a,data.id,d)?{...view,can_card:true}:view;
 }
 if(action==='training.read'){
  const access=trainingAccess(db,a,d),resource=trainingAssignmentResource(db,data.id,d);
  return {...data,trainee_name:one(db,'SELECT display_name FROM person WHERE id=?',[data.trainee_id])?.display_name||'',operation_name:one(db,'SELECT name FROM operation WHERE id=?',[data.operation_id])?.name||'',can_detail:access.allows('training.detail',data.id,resource),can_sop:access.allows('training.read_sop',data.id,resource)};
 }
 if(['employment.read','role_assignment.read'].includes(action))return personnelView(db,trainingAccess(db,a,d),action,data);
 if(action==='calendar.read')return scheduleView(db,trainingAccess(db,a,d),data);
 if(action==='roi.read')return roiView(db,trainingAccess(db,a,d),data);
 if(['skill.read','requirement.read','coverage.read','assessment.read'].includes(action))return competencyView(db,trainingAccess(db,a,d),action,data);
 if(['development.read','bank.read'].includes(action))return developmentView(db,trainingAccess(db,a,d),action,data);
 if(['audit.read','self.read'].includes(action))return qualityView(db,trainingAccess(db,a,d),action,data);
 if(action==='authorization.read')return mentorView(db,trainingAccess(db,a,d),action.split('.')[0],data);
 if(action==='matrix.read'){
  const m=one(db,'SELECT * FROM competency_matrix WHERE id=?',[data.id]),r=matrixResource(db,m.unit_id,JSON.parse(m.roster_json),JSON.parse(m.columns_json),d,m.base_on);
  return {...data,can_detail:trainingAccess(db,a,d).allows('matrix.detail',data.id,r)};
 }
 if(action==='sop.read_history'){
  const v=libraryAccess(db,a,d),id=data.revision_id,active=!data.document_archived;
  return {...data,approval:approvalBadge(db,approvalAccess(db,a,d),id),can_edit:active&&data.state==='draft'&&v.allows('sop.edit_draft',action,id),can_revise:active&&['effective','superseded','withdrawn'].includes(data.state)&&!one(db,"SELECT id FROM document_revision WHERE document_id=? AND state IN ('draft','review','approved')",[data.document_id])&&v.allows('sop.revise',action,id),can_passport:active&&data.state==='draft'&&v.allows('sop.passport',action,id)};
 }
 if(action==='sop.read_effective'){
  const v=libraryAccess(db,a,d),id=data.revision_id;
  return {...data,can_twi:v.allows('sop.read_twi',action,id),can_linked_frv:v.allows('sop.read_linked_frv',action,id),can_revise:!!v.read('sop.read_history',id)&&!one(db,"SELECT id FROM document_revision WHERE document_id=? AND state IN ('draft','review','approved')",[data.document_id])&&v.allows('sop.revise','sop.read_history',id)};
 }
 if(action==='frv.read'){
  const v=libraryAccess(db,a,d);
  return {...data,can_edit:data.state==='draft'&&v.allows('frv.edit_draft',action,data.id),can_finalize:!!a.person_id&&data.state==='draft'&&v.allows('frv.finalize',action,data.id),can_summary:v.allows('frv.read_summary',action,data.id),can_create_sop:data.state!=='archived'&&v.permissions.includes('sop.read_history')&&v.readScope('sop',data.operation_id)&&!!v.read('operation.read',data.operation_id)&&v.allows('sop.create','operation.read',data.operation_id)&&v.allows('sop.from_frv',action,data.id)};
 }
 if(action==='sop.read_steps')return {...data,can_read_photo:photoAllowed(db,a,data.revision_id,d)};
 if(action!=='task.read')return directoryView(db,a,action,data,d);
 const access=trainingAccess(db,a,d),view=qualityView(db,access,action,data),t=one(db,'SELECT kind,followup_assignment_id FROM action_item WHERE id=?',[data.id]);
 const scoped=access.leadershipResultAccess(data.id);
 if(scoped?.role==='owner')return {...view,owner:scoped.ownerName,can_implement:taskDetail(db,access,data.id).cap.implement};
 if(scoped)return {...view,can_implement:false};
 return {...view,can_implement:a.bootstrap!==1&&['open','in_progress','ineffective'].includes(view.state)&&canImplementOwnTask(db,security(db,a.id),a.id,data.id,d)&&(t.kind!=='trainee_training'||!!t.followup_assignment_id)&&(t.kind!=='instructor_training'||!!t.followup_assignment_id)};
}
const policyCatalogue=db=>isCleanLc9(db)?LC9_PERMISSIONS:PERMISSIONS;
const managerPolicy=db=>isCleanLc9(db)?LC9_MANAGER_PERMISSIONS:MANAGER_PERMISSIONS;
function permissionsFor(db,a){
 if(a.bootstrap===1)return [...READ_ACTIONS,...DIRECTORY_COMMANDS,...DETAIL_ACTIONS,...LIBRARY_COMMANDS.filter(x=>x!=='frv.finalize')]; // Unbound bootstrap cannot perform personal decisions.
 const d=day(db),s=security(db,a.id),out=new Set();
 for(const g of s.grants){
  if(g.revoked_at!==null||!period(g,d)||!roleRow(db,g.role_id))continue;
  const arow=one(db,'SELECT person_id,role_id,valid_from,valid_to FROM role_assignment WHERE id=?',[g.assignment_id]);
  if(!arow||arow.person_id!==a.person_id||arow.role_id!==g.role_id||!period(arow,d))continue;
  const policy=s.policies.find(p=>p.role_id===g.role_id&&p.revision===g.policy_revision);
  for(const p of policy?.permissions||[])out.add(p);
 }
 return policyCatalogue(db).filter(p=>out.has(p));
}
function createAccountRecord(db,actor,input,revision,delegated=false){
 if(!delegated)requireAdmin(db,actor,revision);must(keys(input,['person_id','login','password','generate']),400,'Неверные поля аккаунта');
 const {person_id,generate}=input,name=normalizeLogin(input.login);
 must(isId(person_id)&&activePerson(db,person_id)&&employment(db,person_id,day(db)).length===1&&name,422,'Нужен активный сотрудник, одно назначение и уникальный логин');
 must(!one(db,'SELECT id FROM lc81_account WHERE person_id=? OR login=?',[person_id,name]),409,'Аккаунт или логин уже существует');
 must(typeof generate==='boolean'&&(generate?input.password===null:validPassword(input.password)),422,'Укажите стойкий пароль');
 const secret=generate?generatePassword():input.password,id=uuid();
 db.run("INSERT INTO lc81_account(id,person_id,login,password_hash,state,bootstrap,created_at) VALUES(?,?,?,?,'active',0,?)",[id,person_id,name,hashPassword(secret),at()]);
 if(isCleanLc9(db)&&firstSetupState(db)?.phase==='closed')requirePasswordChange(db,id);
 audit(db,actor,'account.create',id);return {id,login:name,...(generate?{issued_password:secret}:{})};
}
function grantRecord(db,actor,input,revision,delegated=false){
 if(!delegated)requireAdmin(db,actor,revision);must(keys(input,['account_id','assignment_id','scope','valid_to']),400,'Неверные поля назначения');
 const a=account(db,input.account_id),d=day(db),assignment=one(db,'SELECT * FROM role_assignment WHERE id=?',[input.assignment_id]);
 must(a&&a.bootstrap!==1&&assignment?.person_id===a.person_id&&assignment.role_id!==config(db).admin&&period(assignment,d)&&roleRow(db,assignment.role_id),422,'Не найдено действующее назначение роли');
 const emp=employment(db,a.person_id,d)[0],p=one(db,'SELECT * FROM lc81_policy WHERE role_id=?',[assignment.role_id]),s=input.scope;
 must(p&&s&&((keys(s,['kind'])&&['self','assigned'].includes(s.kind))||(keys(s,['kind','unit_id'])&&s.kind==='unit_tree'&&rootUnit(db,s.unit_id)===rootUnit(db,emp.unit_id))||(keys(s,['kind','unit_id','shift_id'])&&s.kind==='shift'&&rootUnit(db,s.unit_id)===rootUnit(db,emp.unit_id))),422,'Нет политики или неверная область');
 const shift=s.kind==='shift',canonicalShift=shiftRoleCode(db,assignment.role_id);
 must(shift===canonicalShift&&(!shift||safeShiftPolicy(db,assignment.role_id,JSON.parse(p.permissions_json))),422,'Начальнику смены требуется точная подтверждённая смена и готовая версия профиля');
 must(validAdministrativeScope(JSON.parse(p.permissions_json),s,config(db).site),422,'Недопустимая область административного профиля');
 must(templateAllowsGrant(db,assignment.role_id,s),422,'Область не разрешена опубликованной версией шаблона');
 if(assignment.role_id===config(db).manager)must(s.kind==='unit_tree'&&s.unit_id===config(db).site,422,'Управляющий назначается на площадку');
 const end=input.valid_to;
 must(end===null||typeof end==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(end)&&Number.isFinite(Date.parse(end+'T00:00:00Z'))&&new Date(end+'T00:00:00Z').toISOString().slice(0,10)===end&&end>=d,422,'Неверный срок');
 const roleCode=roleRow(db,assignment.role_id).code,leader=leadershipSpec(roleCode),leaderBasis=leader?leadershipBasis(db,leader.code,s,emp,d):null;
 if(isCleanLc9(db)&&roleCode==='LC81_TWI_LINE_MANAGER'&&s.kind==='unit_tree'&&s.unit_id!==emp.unit_id)must(delegated&&additionalManagerAreaAllowed(db,emp,s.unit_id,d)&&end!==null&&(!emp.valid_to||end<=emp.valid_to)&&(!assignment.valid_to||end<=assignment.valid_to),422,'Дополнительная область требует независимого запроса, точной отдельной области и срока');
 if(leader)must(delegated&&leaderBasis&&leadershipPolicy(JSON.parse(p.permissions_json))&&end!==null&&(!emp.valid_to||end<=emp.valid_to)&&(!assignment.valid_to||end<=assignment.valid_to),422,'Руководящий доступ требует независимого запроса, точной ветки и конечного срока');
 const basis=shift?chooseShiftBasis(db,emp.id,s,d,end,assignment.role_id):null;
 if(shift)must(basis&&(!assignment.valid_to||end!==null&&end<=assignment.valid_to),422,'Нет действующего основания смены или срок выходит за его границы');
 const prior=rows(db,"SELECT * FROM lc81_grant WHERE account_id=? AND assignment_id=? AND policy_revision=? AND state='active'",[a.id,assignment.id,p.revision]).map(g=>({...g,scope:JSON.parse(g.scope_json)})).find(g=>grantStatus(db,g,d,config(db).site)==='effective'&&g.scope.kind===s.kind&&(s.kind!=='unit_tree'||g.scope.unit_id===s.unit_id)&&(s.kind!=='shift'||g.scope.unit_id===s.unit_id&&g.scope.shift_id===s.shift_id));
 must(!prior,409,'Такой доступ уже действует; отзовите прежнее назначение перед изменением срока');
 const id=uuid();db.run("INSERT INTO lc81_grant(id,account_id,role_id,assignment_id,employment_id,scope_json,policy_revision,state,valid_from,valid_to,revoked_at,issued_by,issued_at) VALUES(?,?,?,?,?,?,?,'active',?,?,NULL,?,?)",[id,a.id,assignment.role_id,assignment.id,emp.id,JSON.stringify(s),p.revision,d,end,actor,at()]);
 if(shift)recordShiftBasis(db,id,basis);
 if(leader)recordLeadershipGrant(db,id,leaderBasis);
 audit(db,actor,'grant.create',id);return {id};
}
function assignAccessRecord(db,actor,input,revision,delegated=false){
 if(!delegated)requireAdmin(db,actor,revision);must(keys(input,['account_id','role_id','scope','valid_to']),400,'Неверные поля доступа');
 const a=account(db,input.account_id),d=day(db);
 must(a&&a.bootstrap!==1&&isId(input.role_id)&&input.role_id!==config(db).admin&&roleRow(db,input.role_id)&&one(db,'SELECT role_id FROM lc81_policy WHERE role_id=?',[input.role_id]),422,'Нужен действующий пользователь и роль с настроенными правами');
 const current=rows(db,'SELECT id,valid_from,valid_to FROM role_assignment WHERE person_id=? AND role_id=?',[a.person_id,input.role_id]).filter(r=>period(r,d));
 must(current.length<=1,409,'У сотрудника несколько действующих назначений одной роли');
 let id=current[0]?.id;
 if(!id){
  try{id=domainCreate(db,'role_assignment',{person_id:a.person_id,role_id:input.role_id,valid_from:d,valid_to:null})}catch{throw new PilotError(422,'Не удалось назначить роль; проверьте историю назначений')}
  audit(db,actor,'directory.create.role_assignment',id);
 }
 const result=grantRecord(db,actor,{account_id:a.id,assignment_id:id,scope:input.scope,valid_to:input.valid_to},revision,delegated);
 return {...result,assignment_id:id};
}
function checkPrivate(db,timings=null){
 // RELEASE-4B2: per-call numeric observations of the existing checks.
 // No memoization, no skipped checks, no dependency on the observer.
 let checkpointTime=timings?performance.now():0;
 const lap=name=>{const now=performance.now();timings[name]=now-checkpointTime;checkpointTime=now};
 verifyDb(db);
 if(timings)lap('sqlite');
 // New installations must retain the clean schema generation on every
 // checkpoint write, reopen, backup and restore. No legacy conversion.
 if(firstSetupState(db)||isCleanLc9(db)){
  must(!!firstSetupState(db)&&isCleanLc9(db),409,'Несовместимая схема: требуется новая база LC9');
  checkCleanLc9Schema(db);
 }
 if(timings)lap('clean_schema');
 checkFirstSetupIntegrity(db);
 if(timings)lap('first_setup');
 checkTemporaryPasswordIntegrity(db);
 if(timings)lap('temporary_password');
 checkShiftGrantIntegrity(db);
 if(timings)lap('shift_grants');
 must(one(db,"SELECT value FROM lc81_meta WHERE key='service_schema'")?.value==='1',503,'Неизвестная схема авторизации');
 const tz=one(db,'SELECT value FROM lc81_meta WHERE key=?',[SITE_ZONE_KEY])?.value;
 must(tz===undefined||normalizeZone(tz)!==null,503,'Некорректный часовой пояс хранилища');
 const admins=rows(db,'SELECT * FROM lc81_account WHERE bootstrap=1');
 const cfg=config(db);
 must(isId(cfg.site)&&isId(cfg.admin)&&isId(cfg.manager)&&cfg.admin!==cfg.manager&&admins.length===1&&admins[0].state==='active'&&roleRow(db,cfg.admin)&&roleRow(db,cfg.manager)&&rootUnit(db,cfg.site)===cfg.site,503,'Нарушена целостность начального администратора');
 for(const a of rows(db,'SELECT login,password_hash FROM lc81_account'))must(normalizeLogin(a.login)===a.login&&validHash(a.password_hash),503,'Повреждены данные авторизации');
 const native=isCleanLc9(db);
 for(const p of rows(db,'SELECT * FROM lc81_policy')){
  const ps=JSON.parse(p.permissions_json);must(Array.isArray(ps)&&new Set(ps).size===ps.length&&ps.every(x=>PERMISSIONS.includes(x))&&p.role_id!==cfg.admin,503,'Неверная политика');
  // Fail closed on a pre-release/altered checkpoint. Do not silently strip
  // a persisted permission, upgrade its revision or alter any old database.
  if(native)must(ps.every(x=>LC9_PERMISSIONS.includes(x)),503,'Исключённое архивное право в чистой базе LC9');
 }
 must(!!one(db,'SELECT role_id FROM lc81_policy WHERE role_id=?',[cfg.manager]),503,'Нет политики управляющего');
 if(timings)lap('account_policy_config');
 checkApprovalIntegrity(db);
 if(timings)lap('sop_approval');
 checkFamiliarizationIntegrity(db);
 if(timings)lap('familiarization');
 checkNotificationIntegrity(db);
 if(timings)lap('notifications');
 checkBackgroundIntegrity(db);
 if(timings)lap('background');
 checkPushIntegrity(db);
 if(timings)lap('push');
 checkEmailIntegrity(db);
 if(timings)lap('email');
 must(taskOwnershipIntegrity(db),503,'Нарушена история передачи мероприятий');
 if(timings)lap('task_ownership');
 checkDomainNoticeIntegrity(db);
 if(timings)lap('domain_notices');
 checkSopReviewOwnerIntegrity(db);
 if(timings)lap('sop_review_owner');
 checkRemarkIntegrity(db);
 if(timings)lap('remarks');
 remarkPhotoRefs(db);
 if(timings)lap('remark_photo_refs');
 checkRemarkRoutingIntegrity(db);
 if(timings)lap('remark_routing');
 checkOrgLinksIntegrity(db);
 if(timings)lap('org_links');
 checkInstructorStatusIntegrity(db);
 if(timings)lap('instructor_status');
 checkMatrixPeriodIntegrity(db);
 if(timings)lap('matrix_period');
 checkMatrixLayoutIntegrity(db);
 if(timings)lap('matrix_layout');
 checkMatrixRuleIntegrity(db);
 if(timings)lap('matrix_rule');
 checkMatrixCycleIntegrity(db);
 if(timings)lap('matrix_cycle');
 checkGrantBindingIntegrity(db,[cfg.admin,cfg.manager]);
 if(timings)lap('grant_binding');
 checkAccessRequestsIntegrity(db);
 if(timings)lap('access_requests');
 checkLeadershipIntegrity(db);
 if(timings)lap('leadership');
 checkProductionReportingIntegrity(db);
 if(timings)lap('production_reporting');
 checkLeadershipTaskIntegrity(db);
 if(timings)lap('leadership_task');
 checkTransferRequestsIntegrity(db);
 if(timings)lap('transfer_requests');
 checkTemplateIntegrity(db);
 if(timings)lap('role_templates');
 checkConsoleIntegrity(db);
 if(timings)lap('admin_console');
 if(isCleanLc9(db))checkOwnerWorkRoleIntegrity(db,cfg.site,day(db),firstSetupState(db),cfg.manager);
 if(timings)lap('owner_work_roles');
 if(timings)Object.freeze(timings);
}
const digest=b=>createHash('sha256').update(b).digest('hex');
function pack(db){
 const b=Buffer.from(bytesOf(db));must(b.length<=MAX,503,'Лимит QA-хранилища');
 return Buffer.concat([MAGIC,Buffer.from(digest(b)+'\n'),b]);
}
async function unpack(SQL,file,checkTimings=null){
 const st=await fs.stat(file);must(st.isFile()&&st.size<=MAX+MAGIC.length+65&&st.size>MAGIC.length+165,503,'Размер QA-хранилища');
 return unpackBytes(SQL,await fs.readFile(file),checkTimings);
}
function unpackBytes(SQL,b,checkTimings=null){
 must(b.length<=MAX+MAGIC.length+65&&b.length>MAGIC.length+165,503,'Размер QA-хранилища');
 const off=MAGIC.length+65,body=b.subarray(off);
 must(b.subarray(0,MAGIC.length).equals(MAGIC)&&b.subarray(MAGIC.length,off).toString()===digest(body)+'\n',503,'Повреждён контрольный снимок');
 // RELEASE-4B1: openDb(upgrade:false) verified the same immutable bytes
 // once against their own schema version, and checkPrivate immediately
 // repeated verifyDb against the required SCHEMA_VERSION. Open without
 // migration here and run the complete STRICT checkPrivate exactly once.
 // This is private to the protected checkpoint reader, not a bypass option
 // in openDb. Bounds, FK enforcement and every distinct check remain.
 must(body.length>100&&body.length<=MAX_DB,503,'Недопустимый размер базы');
 const db=new SQL.Database(new Uint8Array(body));
 try{db.run('PRAGMA foreign_keys=ON');checkPrivate(db,checkTimings);return db}catch(e){db.close();throw e}
}
async function checkSources(db,dir){
 let total=0;
 for(const r of refsForDb(db)){
  const file=path.join(dir,'documents',r.sha256+'.json'),stat=await fs.stat(file);
  must(stat.isFile()&&stat.size===r.size&&stat.size<=MAX_CONTENT,503,'Отсутствует или повреждён исходник');
  total+=stat.size;must(total<=PILOT_DOCUMENT_LIMIT,503,'Лимит вложений QA');
  await checkContent(r,new TextDecoder('utf-8',{fatal:true}).decode(await fs.readFile(file)));
 }
}
async function copySources(db,target,readSource,write=atomicReplace){
 await fs.mkdir(path.join(target,'documents'),{mode:0o700});
 let total=0;
 for(const r of refsForDb(db)){
  const text=await checkContent(r,await readSource(r.sha256));
  total+=r.size;must(total<=PILOT_DOCUMENT_LIMIT,503,'Лимит вложений QA');
  await write(path.join(target,'documents',r.sha256+'.json'),Buffer.from(text,'utf8'));
 }
 await checkSources(db,target);
}
function selectRole(db,mapped,fallback,code,name){
 if(mapped!==null&&mapped!==undefined){
  must(isId(mapped)&&roleRow(db,mapped),422,'Выберите существующую активную роль');
  return mapped;
 }
 // Do not infer security roles from job titles or silently duplicate names.
 const collision=rows(db,'SELECT id,code,name FROM business_role').some(r=>r.id===fallback||r.code.toLowerCase()===code.toLowerCase()||r.name.trim().toLowerCase()===name.toLowerCase());
 must(!collision,422,'Роль уже существует: требуется явное сопоставление ID');
 return domainCreate(db,'business_role',{code,name},fallback);
}
// One-file import for a separately approved QA deployment. The upload
// service need only supply a readable file; runtime creates the private
// working directory itself. Never restore onto an existing directory.
const UPLOAD_LIMIT=64*1024*1024,UPLOAD_KEY='uploaded_qa_sha256';
const uploadSha=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
function uploadBytes(s,limit){
 must(typeof s==='string'&&s.length<=Math.ceil(limit/3)*4,400,'Неверный размер вложения загрузки');
 const b=Buffer.from(s,'base64');
 must(b.length<=limit&&b.toString('base64')===s,400,'Неверное кодирование загрузки');return b;
}
export async function restoreUploadedQA({bundleFile,expectedSha,dataDir,password,siteTimeZone=null}){
 must(path.isAbsolute(bundleFile)&&path.isAbsolute(dataDir)&&path.resolve(bundleFile)===bundleFile&&path.resolve(dataDir)===dataDir&&path.dirname(bundleFile)===path.dirname(dataDir)&&bundleFile!==dataDir&&uploadSha(expectedSha)&&validPassword(password),400,'Неверные параметры загрузки QA');
 const info=await fs.lstat(bundleFile);
 must(info.isFile()&&!info.isSymbolicLink()&&info.size>0&&info.size<=UPLOAD_LIMIT,400,'Неверный файл загрузки QA');
 const input=await fs.readFile(bundleFile);
 must(input.length===info.size&&input.length<=UPLOAD_LIMIT&&digest(input)===expectedSha,400,'Контрольная сумма загрузки QA не совпадает');
 let pkg;try{pkg=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(input))}catch{throw new PilotError(400,'Неверный формат загрузки QA')}
 const v2=pkg?.format==='LC81-QA-UPLOAD-2';
 must(keys(pkg,v2?['format','checkpoint','marker','documents','photos']:['format','checkpoint','marker','documents'])&&(v2||pkg.format==='LC81-QA-UPLOAD-1')&&typeof pkg.marker==='string'&&pkg.documents&&typeof pkg.documents==='object'&&!Array.isArray(pkg.documents)&&(!v2||pkg.photos&&typeof pkg.photos==='object'&&!Array.isArray(pkg.photos)),400,'Неверный формат загрузки QA');
 const {SQL}=await pilotSql(),db=unpackBytes(SQL,uploadBytes(pkg.checkpoint,MAX+MAGIC.length+65));
 try{
  must(!firstSetupPending(db),409,'Нельзя восстанавливать незакрытый мастер из загруженной копии');
  must(pkg.marker===meta(db,'database_id')+'\n',400,'Маркер загруженной базы не совпадает');
  must(!siteTimeZone||siteClock(db).configured&&normalizeZone(siteClock(db).zone)===normalizeZone(siteTimeZone),409,'Часовой пояс уже хранится в базе; настройте его явно через администратора');
  const refs=refsForDb(db),names=Object.keys(pkg.documents);
  must(names.length===refs.length&&names.every(uploadSha)&&refs.every(r=>Object.hasOwn(pkg.documents,r.sha256)),400,'Набор загруженных документов не совпадает');
  const documents=new Map();let total=0;
  for(const r of refs){
   const bytes=uploadBytes(pkg.documents[r.sha256],MAX_CONTENT);
   total+=bytes.length;must(total<=PILOT_DOCUMENT_LIMIT&&bytes.length===r.size,400,'Размер загруженного документа не совпадает');
   const text=await checkContent(r,new TextDecoder('utf-8',{fatal:true}).decode(bytes));documents.set(r.sha256,text);
  }
  const photoRefs=remarkPhotoRefs(db),photoNames=Object.keys(v2?pkg.photos:{});
  must((v2||!photoRefs.length)&&photoNames.length===photoRefs.length&&photoNames.every(uploadSha)&&photoRefs.every(r=>Object.hasOwn(pkg.photos,r.sha256)),400,'Набор загруженных фотографий не совпадает');
  const photos=new Map();let photoTotal=0;
  for(const r of photoRefs){
   const b=uploadBytes(pkg.photos[r.sha256],REMARK_PHOTO_MAX);photoTotal+=b.length;
   must(photoTotal<=REMARK_PHOTO_TOTAL&&b.length===r.size,400,'Размер загруженной фотографии не совпадает');
   validateUploadedRemarkPhoto(r,b);photos.set(r.sha256,b);
  }
  // All imported credentials are replaced. Only the administrator gets
  // the explicitly supplied new secret. Staff keep their existing roles
  // and state but cannot authenticate with any previously issued password.
  tx(db,()=>{
   const administrator=one(db,'SELECT id FROM lc81_account WHERE bootstrap=1');
   for(const {id,bootstrap} of rows(db,'SELECT id,bootstrap FROM lc81_account')){
    db.run('UPDATE lc81_account SET password_hash=?,credential_revision=credential_revision+1 WHERE id=?',[hashPassword(bootstrap===1?password:generatePassword()),id]);
   }
   db.run('INSERT OR REPLACE INTO lc81_meta VALUES(?,?)',[UPLOAD_KEY,expectedSha]);
   audit(db,administrator.id,'storage.qa_upload',administrator.id);
  });checkPrivate(db);
  // mkdir is exclusive. No modification or cleanup of preexisting storage.
  await fs.mkdir(dataDir,{mode:0o700});
  const lock=path.join(dataDir,'writer.lock'),handle=await fs.open(lock,'wx',0o600);
  try{
   await handle.close();
   await copySources(db,dataDir,async sha=>documents.get(sha));
   for(const r of photoRefs)await persistRemarkPhoto(dataDir,r,photos.get(r.sha256));
   checkRemarkPhotoFiles(db,dataDir);
   const checkpoint=pack(db);
   await atomicReplace(path.join(dataDir,'secure.lc81'),checkpoint);
   await atomicReplace(path.join(dataDir,'initialized'),Buffer.from(pkg.marker));
   const checked=await unpack(SQL,path.join(dataDir,'secure.lc81'));
   try{await checkSources(checked,dataDir);checkRemarkPhotoFiles(checked,dataDir);must(meta(checked,'database_id')+'\n'===pkg.marker,503,'Копия не подтверждена')}finally{checked.close()}
   must((await fs.readFile(path.join(dataDir,'secure.lc81'))).equals(checkpoint),503,'Копия не подтверждена');
  }finally{await fs.rm(lock,{force:true})}
 }finally{db.close()}
}
async function storageStep(step,fn){
 try{return await fn()}catch(e){if(e&&typeof e==='object')e.lc81StorageStep=step;throw e}
}
export async function openSecureQA({dataDir,initialize=false,login='admin',password,write=atomicReplace,seed=null,siteTimeZone=null,importDigest=null,pushConfig=null,pushSender=sendWebPush,emailConfig=null,emailSender=sendSmtp,firstSetup=false,ownerMaintenance=false,nativeOnly=false,mutationProfile=null}){
 // Optional in-process QA observer, never an HTTP or environment option.
 // It receives only successful write timings/size/memory; no record data.
 must(mutationProfile===null||typeof mutationProfile==='function',400,'Неверный наблюдатель QA');
 must(typeof firstSetup==='boolean'&&typeof ownerMaintenance==='boolean'&&typeof nativeOnly==='boolean'&&!(firstSetup&&seed),400,'Мастер только для новой базы без импорта');
 must(!nativeOnly||(!seed&&!importDigest),409,'Требуется чистая база LC9');
 const selectedZone=siteTimeZone===null?null:normalizeZone(siteTimeZone);
 must(siteTimeZone===null||selectedZone,422,'Укажите корректный IANA часовой пояс предприятия');
 must(path.isAbsolute(dataDir)&&dataDir!==path.parse(dataDir).root,503,'Требуется отдельная абсолютная папка QA');
 const {SQL,schema:domainSchema,migration}=await pilotSql();
 let fresh=false;
 try{await fs.mkdir(dataDir,{mode:0o700});fresh=true}catch(e){if(e.code!=='EEXIST')throw e}
 // An explicit init flag is required only for a newly created directory.
 // Never initialize an existing empty/corrupt directory or legacy volume.
 if(seed&&!fresh)throw new PilotError(409,'Миграция только в новую папку');
 if(fresh&&!initialize){await fs.rmdir(dataDir);throw new PilotError(503,'Первичный запуск требует явной инициализации')}
 if(fresh&&nativeOnly&&!firstSetup){await fs.rmdir(dataDir);throw new PilotError(409,'Требуется чистая база LC9')}
 if(fresh&&firstSetup&&!selectedZone){await fs.rmdir(dataDir);throw new PilotError(422,'Для первичной настройки укажите часовой пояс предприятия')}
 if(fresh&&(!normalizeLogin(login)||!validPassword(password))){await fs.rmdir(dataDir);throw new PilotError(503,'Требуется начальный секрет администратора')}
 const lock=path.join(dataDir,'writer.lock'),file=path.join(dataDir,'secure.lc81'),marker=path.join(dataDir,'initialized');
 const h=await storageStep('LOCK',()=>fs.open(lock,'wx',0o600));await h.close();
 let current,poisoned=false,closed=false,copying=false,tail=Promise.resolve(),queued=0;
 const release=()=>fs.rm(lock,{force:true});
 try{
  if(fresh){
   current=seed?await readSnapshot(SQL,seed.snapshot.manifest,seed.snapshot.bytes):createDb(SQL,domainSchema,migration);
   if(firstSetup)createCleanLc9Schema(current);
   must(!one(current,"SELECT name FROM sqlite_master WHERE name LIKE 'lc81_%' LIMIT 1"),422,'Источник уже содержит закрытые таблицы');
   if(seed){
    must(isId(seed.siteId)&&rootUnit(current,seed.siteId)===seed.siteId&&one(current,"SELECT id FROM org_unit WHERE id=? AND kind='Предприятие'",[seed.siteId]),422,'Выберите корень предприятия');
    must(rows(current,'SELECT id FROM org_unit WHERE archived=0').every(u=>rootUnit(current,u.id)===seed.siteId),422,'Пока поддерживается миграция одного предприятия; другие корни не удаляются');
   }
   current.run(schema);
   tx(current,()=>{
    current.run("INSERT INTO lc81_meta VALUES('service_schema','1')");
    // New empty installations use files. Imported legacy pilots remain
    // compatible until the explicit offline photo-copy conversion.
    if(!seed)current.run('INSERT INTO lc81_meta VALUES(?,?)',[PHOTO_STORAGE_KEY,PHOTO_STORAGE_FILES]);
    if(selectedZone)current.run('INSERT INTO lc81_meta VALUES(?,?)',[SITE_ZONE_KEY,selectedZone]);
    const site=seed?seed.siteId:domainCreate(current,'org_unit',{code:'LC81-QA',name:'Учебное предприятие',kind:'Предприятие',parent_id:null},SITE);
    const admin=selectRole(current,seed?.adminRoleId,ADMIN_ROLE,'LC81_ACCESS_ADMIN','Администратор');
    const manager=selectRole(current,seed?.managerRoleId,MANAGER_ROLE,'LC81_CENTER_MANAGER','Управляющий центром TWI');
    must(admin!==manager,422,'Административная и рабочая роли должны различаться');
    for(const [k,v] of [['site_id',site],['admin_role_id',admin],['manager_role_id',manager]])current.run('INSERT INTO lc81_meta VALUES(?,?)',[k,v]);
    if(seed)current.run("INSERT INTO lc81_meta VALUES('migrated_snapshot_sha256',?)",[seed.snapshot.manifest.snapshot_sha256]);
    current.run('INSERT INTO lc81_policy VALUES(?,1,?)',[manager,JSON.stringify(managerPolicy(current))]);
    const id=uuid();current.run('INSERT INTO lc81_account(id,person_id,login,password_hash,state,bootstrap,created_at) VALUES(?,NULL,?,?,\'active\',1,?)',[id,normalizeLogin(login),hashPassword(password),at()]);
    audit(current,id,seed?'bootstrap.migrated':'bootstrap',id);
    if(!seed)installMissingRolePresets(current,[admin,manager],payload=>domainCreate(current,'business_role',payload),roleId=>audit(current,id,'role.preset.install',roleId));
    if(firstSetup){initializeFirstSetup(current,site,id,at());audit(current,id,'lc9.first_setup.authorize',site)}
   });
   checkPrivate(current);
   if(seed)await copySources(current,dataDir,seed.readSource,write);
   else await fs.mkdir(path.join(dataDir,'documents'),{mode:0o700});
   await write(file,pack(current));
   await write(marker,Buffer.from(meta(current,'database_id')+'\n'));
   current.close();current=null;
  }
  current=await storageStep('CHECKPOINT',()=>unpack(SQL,file));
  must(!nativeOnly||isCleanLc9(current),409,'Требуется чистая база LC9');
  must(!firstSetup||!!firstSetupState(current),409,'Мастер не запускается на действующей или мигрированной базе');
  must(importDigest===null||uploadSha(importDigest)&&one(current,'SELECT value FROM lc81_meta WHERE key=?',[UPLOAD_KEY])?.value===importDigest,409,'Загрузка QA не совпадает с существующим хранилищем');
  must(!selectedZone||siteClock(current).configured&&normalizeZone(siteClock(current).zone)===selectedZone,409,'Часовой пояс уже хранится в базе; настройте его явно через администратора');
  must((await storageStep('MARKER',()=>fs.readFile(marker,'utf8')))===meta(current,'database_id')+'\n',503,'Отсутствует или повреждён маркер инициализации');
  await storageStep('DOCUMENTS',()=>checkSources(current,dataDir));
  await storageStep('PHOTOS',()=>checkRemarkPhotoFiles(current,dataDir));
 }catch(e){current?.close();await release();throw e}
 const ready=()=>must(!closed&&!poisoned,503,'Защищённое хранилище требует проверки');
 const read=fn=>{
  ready();const db=current;if(readSecurityMemo.has(db))return fn(db);
  readSecurityMemo.set(db,new Map());
  try{return withCommittedReadMemo(db,()=>fn(db))}finally{readSecurityMemo.delete(db)}
 };
 // Staff lists contain authorized projections only. The cache belongs to
 // this committed checkpoint, has bounded size and is invalidated on every
 // successful mutation (including grants, policies and transfers).
 const staffCache=new Map();
 function staffEntries(db,a,action,d){
  const key=JSON.stringify([a.id,a.credential_revision,action,d]);
  let value=staffCache.get(key);
  if(value){staffCache.delete(key);staffCache.set(key,value);return value}
  const sec=security(db,a.id),site=a.bootstrap===1?config(db).site:null;
  const items=rows(db,'SELECT id FROM person WHERE archived=0 ORDER BY id').flatMap(({id})=>{
   const r=site?readManagerProjection(db,site,action,id,d):readAuthorized(db,sec,a.id,action,id,d);
   return r?[r.data]:[];
  });
  value={items,views:new Map()};
  if(items.length<=10000){
   while(staffCache.size>=8||([...staffCache.values()].reduce((n,x)=>n+x.items.length,0)+items.length)>40000)staffCache.delete(staffCache.keys().next().value);
   staffCache.set(key,value);
  }
  return value;
 }
 function staffView(db,a,action,d,entry,row){
  let v=entry.views.get(row.id);
  if(!v){v=projectView(db,a,action,row,d);entry.views.set(row.id,v)}
  // Returned values are not mutable references to cached access data.
  return structuredClone(v);
 }
 function mutate(fn,beforeWrite=null){
  ready();
  if(copying||queued>=8){const e=new PilotError(429,'Очередь сохранения занята');e.retryAfter=1;throw e}
  queued++;
  const profile=mutationProfile?{queue_depth:queued,candidate_checks_ms:{},readback_checks_ms:{}}:null,admittedAt=profile?performance.now():0;
  let last=admittedAt;
  const phase=name=>{if(profile){const now=performance.now();profile[name]=now-last;last=now}};
  const task=tail.then(async()=>{
   ready();phase('queue_ms');
   const candidate=openDb(SQL,bytesOf(current),{upgrade:false});phase('clone_ms');
   try{
    const result=tx(candidate,()=>{const mark=domainEventWatermark(candidate),value=fn(candidate);captureDomainNotices(candidate,mark,siteClock(candidate));protectLastAccessAdmin(current,candidate,config(candidate).site,day(candidate));return value});
    phase('transaction_ms');checkPrivate(candidate,profile?.candidate_checks_ms??null);phase('candidate_check_ms');
    if(beforeWrite)await beforeWrite(candidate);
    phase('source_write_ms');
    try{
     const packed=pack(candidate);phase('pack_ms');
     if(profile)profile.checkpoint_bytes=packed.length;
     await write(file,packed);phase('durable_write_ms');
     const back=await unpack(SQL,file,profile?.readback_checks_ms??null);
     try{phase('readback_check_ms');must((await fs.readFile(file)).equals(packed),503,'Запись не подтверждена')}finally{back.close()}
     phase('byte_compare_ms');
    }catch(e){poisoned=true;throw new PilotError(503,'Запись не подтверждена; требуется проверка хранилища')}
    current.close();current=candidate;staffCache.clear();phase('publish_ms');
    // Keep diagnostics outside the transaction, durable write, poison and
    // publication decisions. A failed observer cannot undo a commit or
    // turn a confirmed write into an HTTP error. No samples for rejects.
    if(profile)try{
     const m=process.memoryUsage();
     mutationProfile(Object.freeze({...profile,total_ms:last-admittedAt,rss_bytes:m.rss,heap_used_bytes:m.heapUsed,external_bytes:m.external,array_buffer_bytes:m.arrayBuffers}));
    }catch{}
    return result;
   }finally{if(candidate!==current)candidate.close()}
  });
  tail=task.catch(()=>{}).finally(()=>{queued--});return task;
 }
 const readFile=async ref=>{
  const name=path.join(dataDir,'documents',ref.sha256+'.json'),st=await fs.stat(name);
  must(st.isFile()&&st.size===ref.size&&st.size<=MAX_CONTENT,503,'Исходник не подтверждён');
  return new TextDecoder('utf-8',{fatal:true}).decode(await fs.readFile(name));
 };
 async function persistSource(candidate,ref,text){
  const refs=refsForDb(candidate);
  must(refs.some(x=>x.sha256===ref.sha256)&&refs.reduce((n,x)=>n+x.size,0)<=PILOT_DOCUMENT_LIMIT,413,'Лимит исходников');
  const dir=path.join(dataDir,'documents'),name=path.join(dir,ref.sha256+'.json');
  let existing=false;
  try{await fs.stat(name);existing=true}catch(e){if(e.code!=='ENOENT')throw e}
  if(!existing){
   let total=0;
   for(const file of await fs.readdir(dir,{withFileTypes:true})){
    must(file.isFile(),503,'Неизвестный объект в хранилище');
    total+=(await fs.stat(path.join(dir,file.name))).size;
   }
   must(total+ref.size<=PILOT_DOCUMENT_LIMIT,413,'Лимит исходников, включая неподтверждённые файлы');
   await write(name,Buffer.from(text,'utf8'));
  }
  await checkContent(ref,await readFile(ref));
 }
 function checkedAccount(db,actor,revision){const a=account(db,actor);must(a&&a.credential_revision===revision,401,'Сеанс завершён');return a}
 function setupContext(db,actor){const cfg=config(db),clock=siteClock(db);return {setup:firstSetupState(db),site:cfg.site,protectedRoles:[cfg.admin,cfg.manager],day:clock.day,at:clock.at,contextFor:id=>{const a=account(db,id);return a?lc9AdminContext(db,a):null},create:(type,payload)=>{const id=domainCreate(db,type,payload);audit(db,actor,'directory.create.'+type,id);return id},createAccount:input=>createAccountRecord(db,actor,input,undefined,true),assignAccess:input=>assignAccessRecord(db,actor,input,undefined,true),audit:(action,target)=>audit(db,actor,action,target)}}
 const resolveCtx=(db,actor,revision,input)=>resolveLibraryContext(db,input,libraryAccess(db,checkedAccount(db,actor,revision),day(db)));
 // Volatile process heartbeat: no write just to prove that an empty scan ran.
 let notificationScan=null,pushRunning=false,emailRunning=false;
 return {
  get healthy(){return !closed&&!poisoned},
  authenticate(login,password){return read(db=>{
   const name=normalizeLogin(login);const a=name&&one(db,'SELECT * FROM lc81_account WHERE login=?',[name]);
   const ok=verifyPassword(password,a?.password_hash);
   return ok?(setupActor(db,a.id)?setupSession(db,a):account(db,a.id)?sessionView(db,a):null):null;
  })},
  session(id,revision,withWorkspace=true){return read(db=>{const op=setupActor(db,id,revision);if(op)return setupSession(db,op);const a=account(db,id);return a&&a.credential_revision===revision?sessionView(db,a,withWorkspace):null})},
  lc9FirstSetup(actor,revision){return read(db=>viewFirstSetup(db,actor,revision,setupContext(db,actor)))},
  lc9FirstSetupPreview(actor,revision,f){return read(db=>previewFirstSetup(db,actor,revision,f,setupContext(db,actor)))},
  lc9FirstSetupConfigure(actor,revision,f){return mutate(db=>configureFirstSetup(db,actor,revision,f,setupContext(db,actor)))},
  lc9FirstSetupFinish(actor,revision,f){return mutate(db=>finishFirstSetup(db,actor,revision,f,setupContext(db,actor)))},
  lc9FirstSetupReset(actor,revision,f){return mutate(db=>resetFirstSetupLogin(db,actor,revision,f,setupContext(db,actor)))},
  // Only called by the login handler after verification of the actual secret.
  lc9ConfirmLogin(actor,revision){if(!read(db=>!passwordChangeRequired(db,actor)&&needsSetupLoginReceipt(db,actor,revision,setupContext(db,actor))))return Promise.resolve();return mutate(db=>confirmSetupLogin(db,actor,revision,setupContext(db,actor)))},
  // Not routed over HTTP; the offline owner opens the exclusive writer.
  lc9OwnerAccessAppointment(f){must(ownerMaintenance,403,'Только локальная процедура владельца');return mutate(db=>{const s=firstSetupState(db);must(s?.phase==='closed',403,'Мастер не закрыт');return ownerAccessAppointment(db,f,setupContext(db,s.actor))})},
  lc9OwnerAccessRevoke(f){must(ownerMaintenance,403,'Только локальная процедура владельца');return mutate(db=>{const s=firstSetupState(db);must(s?.phase==='closed',403,'Мастер не закрыт');return ownerAccessRevoke(db,f,setupContext(db,s.actor))})},
  lc9OwnerWorkAppointment(f){must(ownerMaintenance,403,'Только локальная процедура владельца');return mutate(db=>{const s=firstSetupState(db);must(s?.phase==='closed',403,'Мастер не закрыт');return ownerWorkAppointment(db,f,setupContext(db,s.actor))})},
  lc9OwnerWorkReplace(f){must(ownerMaintenance,403,'Только локальная процедура владельца');return mutate(db=>{const s=firstSetupState(db);must(s?.phase==='closed',403,'Мастер не закрыт');const c=setupContext(db,s.actor),result=ownerWorkReplace(db,f,c);if(result.role_key!=='unit_head')notifySignerReplacement(db,result,s.actor,c);return result})},
  lc9OwnerWorkRevoke(f){must(ownerMaintenance,403,'Только локальная процедура владельца');return mutate(db=>{const s=firstSetupState(db);must(s?.phase==='closed',403,'Мастер не закрыт');return ownerWorkRevoke(db,f,setupContext(db,s.actor))})},
  adminData(actor,revision){return read(db=>{
   requireAdmin(db,actor,revision);
   return {clock:siteClock(db),setup:{operations:one(db,'SELECT count(*) n FROM operation WHERE archived=0').n,sop:one(db,"SELECT count(*) n FROM document WHERE archived=0 AND kind='sop'").n,frv:one(db,"SELECT count(*) n FROM frv_study WHERE state<>'archived'").n},accounts:rows(db,'SELECT * FROM lc81_account ORDER BY login').map(a=>({...sanitized(db,a),employment_active:a.bootstrap===1||employment(db,a.person_id,day(db)).length===1})),
    people:rows(db,'SELECT id,display_name,employee_code FROM person WHERE archived=0 ORDER BY display_name'),
    units:rows(db,'SELECT id,parent_id,name,code FROM org_unit WHERE archived=0 ORDER BY name'),
    roles:rows(db,'SELECT id,code,name FROM business_role WHERE archived=0 ORDER BY name'),
    assignments:rows(db,'SELECT id,person_id,role_id,valid_from,valid_to,rev FROM role_assignment ORDER BY valid_from DESC,id'),
    employment:rows(db,'SELECT id,person_id,unit_id,valid_from,valid_to,rev FROM person_assignment ORDER BY valid_from DESC,id'),
    policies:rows(db,'SELECT * FROM lc81_policy').map(p=>({role_id:p.role_id,revision:p.revision,permissions:JSON.parse(p.permissions_json)})),
    grants:rows(db,'SELECT id,account_id,role_id,assignment_id,employment_id,scope_json,policy_revision,state,valid_from,valid_to,revoked_at FROM lc81_grant ORDER BY issued_at DESC,id').map(g=>{const x={...g,scope:JSON.parse(g.scope_json)};const cfg=config(db),status=grantStatus(db,x,day(db),cfg.site);return {...x,status,...grantBindingView(db,x,cfg.site,[cfg.admin,cfg.manager],status)}}),
    actions:policyCatalogue(db),lc9_managed_roles:rows(db,'SELECT id FROM business_role WHERE archived=0').filter(r=>managedTemplate(db,r.id)).map(r=>r.id),audit:auditView(db),site:config(db).site,protectedRoles:[config(db).admin,config(db).manager],rolePresets:rolePresetStatus(db,[config(db).admin,config(db).manager])};
  })},
  // Transitional QA entry. Final reference/access administrator profiles are
  // separate work; do not grant these commands to ordinary role assignments.
  lc9ConfirmIndependent(actor,revision,f){return mutate(db=>{requireAdmin(db,actor,revision);const cfg=config(db),clock=siteClock(db);return confirmIndependent(db,{accountId:actor,site:cfg.site,protectedRoles:[cfg.admin,cfg.manager],at:clock.at,status:g=>grantStatus(db,g,clock.day,cfg.site),audit:(action,target)=>audit(db,actor,action,target)},f)})},
  lc9OrgLinks(actor,revision){return read(db=>{
   const a=checkedAccount(db,actor,revision),c=lc9AdminContext(db,a);
   must(administrativeCapabilities(db,c).reference,403,'Требуются полномочия администратора справочников');
   const d=orgLinksAdmin(db,c.site,c.day);
   if(c.bootstrap)return d;
   // Global dictionary responsibility is NOT a right to staff records,
   // workplace assignments, employment history or management relationships.
   const visible={...d,mode:'reference',people:[],employment:[],workplaces:[],regimes:[],places:[],reporting:[],closures:d.closures.filter(x=>x.kind==='shift')};
   const catalog=(type,action)=>{
    if(!permissionsFor(db,a).includes(action))return null;
    const records=rows(db,'SELECT id FROM '+type+' WHERE archived=0 ORDER BY id').map(({id})=>readFor(db,a,action,id,c.day)?.data??null);
    return records.some(x=>x===null)?null:records;
   };
   return {...visible,reference_quality:referenceQuality(visible,{professions:catalog('profession','profession.read'),positions:catalog('position','position.read')})};
  })},
  lc9ChangeOrgLinks(actor,revision,f){return mutate(db=>{
   const a=checkedAccount(db,actor,revision),c=lc9AdminContext(db,a);
   must(administrativeCapabilities(db,c).reference,403,'Требуются полномочия администратора справочников');
   must(c.bootstrap||['classify_branch','bind_shift'].includes(f?.command)||f?.command==='close'&&f.kind==='shift',403,'Требуется отдельное полномочие на кадровые связи');
   return changeOrgLinks(db,c,f);
  })},
  lc9ShiftWorkspace(actor,revision,f){return read(db=>shiftWorkspace(db,lc9AdminContext(db,checkedAccount(db,actor,revision)),f))},
  lc9LeadershipManagement(actor,revision,grantId,offset){return read(db=>leadershipManagement(db,leadershipManagementContext(db,checkedAccount(db,actor,revision)),grantId,offset))},
  lc9ChangeLeadershipManagement(actor,revision,f){return mutate(db=>changeLeadershipManagement(db,leadershipManagementContext(db,checkedAccount(db,actor,revision)),f))},
  lc9ShiftPlans(actor,revision,grantId){return read(db=>{const a=checkedAccount(db,actor,revision);return shiftPlanView(db,lc9AdminContext(db,a),trainingAccess(db,a,day(db)),grantId)})},
  lc9ShiftMatrixCandidates(actor,revision,grantId,page){return read(db=>{const a=checkedAccount(db,actor,revision);return shiftMatrixCandidates(db,lc9AdminContext(db,a),trainingAccess(db,a,day(db)),grantId,page)})},
  lc9ShiftMatrixOptions(actor,revision,f){return read(db=>{const a=checkedAccount(db,actor,revision);return shiftMatrixOptions(db,lc9AdminContext(db,a),trainingAccess(db,a,day(db)),f)})},
  async lc9CreateShiftMatrixBatch(actor,revision,f){
   const resolve=db=>{const a=checkedAccount(db,actor,revision);return resolveShiftMatrixBatch(db,lc9AdminContext(db,a),trainingAccess(db,a,day(db)),f)};
   const first=read(db=>resolve(db).map(x=>x.resolved));
   try{await verifyDomainEvents(first.map(x=>({id:uuid(),entity_type:'training_assignment',entity_id:uuid(),operation:'create',expected_revision:0,payload:x.payload,occurred_at:at()})),ref=>readFile(ref))}
   catch(e){throw new PilotError(422,'Проверьте исходные СОП и планы TWI: '+String(e.message||'ошибка').split('\n')[0].slice(0,200))}
   return mutate(db=>{
    const next=resolve(db);
    must(JSON.stringify(next.map(x=>x.resolved))===JSON.stringify(first),409,'Основание или полномочия изменились; обновите подбор');
    return {items:next.map(x=>createTraining(db,x.resolved,x.access))};
   });
  },
  lc9CreateShiftPlan(actor,revision,f){return mutate(db=>{const a=checkedAccount(db,actor,revision);return shiftPlanCreate(db,lc9AdminContext(db,a),trainingAccess(db,a,day(db)),f)})},
  lc9ApproveShiftPlan(actor,revision,f){return mutate(db=>{const a=checkedAccount(db,actor,revision);return shiftPlanApprove(db,lc9AdminContext(db,a),trainingAccess(db,a,day(db)),f)})},
  lc9PersonnelLinks(actor,revision){return read(db=>personnelLinksView(db,lc9AdminContext(db,checkedAccount(db,actor,revision))))},
  lc9ChangePersonnelLinks(actor,revision,f){return mutate(db=>changePersonnelLinks(db,lc9AdminContext(db,checkedAccount(db,actor,revision)),f))},
  lc9Console(actor,revision){return read(db=>{
   const c=lc9AdminContext(db,checkedAccount(db,actor,revision)),view=consoleView(db,c);
   const copies=templateCatalog(db,c).templates.map(t=>({id:t.role_id,name:t.role.name,kind:'copy',rights:t.rights?.version??null,menu:t.menu?.version??null,scopes:t.rights?.data.scopes??[],permissions:t.rights?.data.permissions??[]}));
   const presets=rolePresetStatus(db,c.protectedRoles).map(p=>({id:p.role_id,name:p.name,kind:'preset',status:p.status,scopes:[p.scope],permissions:p.permissions}));
   return {...view,clock:siteClock(db),can_edit_templates:c.bootstrap,can_edit_native_menus:isCleanLc9(db),templates:[...presets,...copies]};
  })},
  lc9NativeMenus(actor,revision){return read(db=>{
   const c=requireConsole(db,lc9AdminContext(db,checkedAccount(db,actor,revision)));
   must(isCleanLc9(db),404,'Редактор штатных меню доступен в чистой LC9');
   return nativeMenuCatalog(db,rolePresetStatus(db,c.protectedRoles));
  })},
  lc9PublishNativeMenu(actor,revision,f){return mutate(db=>{
   const c=requireConsole(db,lc9AdminContext(db,checkedAccount(db,actor,revision)));
   must(isCleanLc9(db),404,'Редактор штатных меню доступен в чистой LC9');
   return publishNativeMenu(db,c,rolePresetStatus(db,c.protectedRoles),f,(before,after,note)=>recordIntegrationChange(db,c,'menu.publish',before,after,note));
  })},
  lc9AssignDashboard(actor,revision,f){return mutate(db=>{
   const c=requireConsole(db,lc9AdminContext(db,checkedAccount(db,actor,revision)));must(isCleanLc9(db),404,'Настройка кабинета доступна в чистой LC9');
   return assignDashboard(db,c,f,id=>{const a=account(db,id);return a?sessionView(db,a,true).lc9_navigation:null});
  })},
  lc9ConsoleAccount(actor,revision,f){return mutate(db=>changeConsoleAccount(db,lc9AdminContext(db,checkedAccount(db,actor,revision)),f,input=>createAccountRecord(db,actor,input,revision,true)))},
  lc9ConsoleRevoke(actor,revision,f){return mutate(db=>revokeConsoleGrant(db,lc9AdminContext(db,checkedAccount(db,actor,revision)),f))},
  lc9ConsoleJournal(actor,revision){return read(db=>consoleJournal(db,lc9AdminContext(db,checkedAccount(db,actor,revision))))},
  // Internal read: returns only two switches, not environment values.
  lc9AiSettings(){return read(db=>aiSettings(db))},
  lc9ChangeAi(actor,revision,f,infrastructure){return mutate(db=>changeAiSetting(db,lc9AdminContext(db,checkedAccount(db,actor,revision)),f,infrastructure))},
  lc9EmailSwitch(actor,revision,f){return mutate(db=>{
   const c=requireConsole(db,lc9AdminContext(db,checkedAccount(db,actor,revision)));
   must(keys(f,['expected_revision','enabled','note','confirmed'])&&typeof f.enabled==='boolean'&&typeof f.note==='string'&&f.note.trim().length>0&&f.note.length<=500&&f.confirmed===true,400,'Подтвердите настройку почты и основание');
   const old=emailAdminStatus(db,emailConfig,siteClock(db)).policy;
   must(old.rev===f.expected_revision,409,'Настройка изменилась');
   must(old.configured&&old.enabled!==f.enabled,422,'Нет настроенного SMTP-профиля или изменение не требуется');
   // Delegated administrators cannot change address routing, server, body
   // visibility or categories. Existing operator-approved settings remain.
   const next=setEmailPolicy(db,actor,siteClock(db),emailConfig,{expected_revision:old.rev,enabled:f.enabled,profile_id:old.profile_id,categories:old.categories,max_attempts:old.max_attempts,include_title:old.include_title},(action,target)=>audit(db,actor,action,target));
   recordIntegrationChange(db,c,'integration.email.policy',{enabled:old.enabled,rev:old.rev},{enabled:next.enabled,rev:next.rev},f.note);return next;
  })},
  lc9EmailRetry(actor,revision,f){return mutate(db=>{
   const c=requireConsole(db,lc9AdminContext(db,checkedAccount(db,actor,revision)));
   must(keys(f,['id','expected_attempts','expected_next_attempt_at','note','confirmed'])&&typeof f.note==='string'&&f.note.trim().length>0&&f.note.length<=500&&f.confirmed===true,400,'Подтвердите повтор и основание');
   const clock=siteClock(db),accessFor=id=>{const a=account(db,id);return a&&approvalAccess(db,a,clock.day)};
   const r=expediteEmailRetry(db,clock,emailConfig,accessFor,{id:f.id,expected_attempts:f.expected_attempts,expected_next_attempt_at:f.expected_next_attempt_at});
   recordIntegrationChange(db,c,'integration.email.retry',r.before,r.after,f.note,r.person_id);return {id:r.id,state:'retry'};
  })},
  lc9IntegrationStatus(actor,revision){return read(db=>{
   requireConsole(db,lc9AdminContext(db,checkedAccount(db,actor,revision)));const clock=siteClock(db);
   const email=emailAdminStatus(db,emailConfig,clock),push=pushAdminStatus(db,pushConfig);
   const accessFor=id=>{const a=account(db,id);return a&&approvalAccess(db,a,clock.day)};
   const background=backgroundStatus(db,clock,accessFor);
   return {ai:aiSettings(db),email:{policy:email.policy,counts:email.counts,worker_disabled:email.worker_disabled,journal:email.journal.map(j=>({id:j.id,person:j.person,category:j.category,created_at:j.created_at,state:j.state,attempts:j.attempts,last_code:j.last_code,next_attempt_at:j.next_attempt_at,can_retry:!email.worker_disabled&&j.state==='retry'&&['smtp_temporary','smtp_connection'].includes(j.last_code)&&j.next_attempt_at>clock.at&&j.attempts<email.policy.max_attempts}))},notifications:{enabled:background.enabled,worker_disabled:background.worker_disabled,counts:background.counts,last_finished:background.last_finished,push:{enabled:push.enabled,configured:push.configured,counts:push.counts,active_devices:push.active_devices}},clock:siteClock(db)};
  })},
  lc9Templates(actor,revision){return read(db=>templateCatalog(db,lc9AdminContext(db,requireAdmin(db,actor,revision))))},
  lc9CreateTemplate(actor,revision,f){return mutate(db=>createTemplate(db,lc9AdminContext(db,requireAdmin(db,actor,revision)),f,p=>domainCreate(db,'business_role',p)))},
  lc9SaveTemplateDraft(actor,revision,f){return mutate(db=>saveTemplateDraft(db,lc9AdminContext(db,requireAdmin(db,actor,revision)),f))},
  lc9TemplatePreview(actor,revision,f){return read(db=>templatePreview(db,lc9AdminContext(db,requireAdmin(db,actor,revision)),f))},
  lc9PublishTemplate(actor,revision,f){return mutate(db=>publishTemplate(db,lc9AdminContext(db,requireAdmin(db,actor,revision)),f))},
  lc9EffectiveAccess(actor,revision,person){
   return read(db=>{
    if(isCleanLc9(db)){
     const c=requireConsole(db,lc9AdminContext(db,checkedAccount(db,actor,revision)));
     must(isId(person)&&consoleView(db,c).accounts.some(x=>x.person_id===person),404,'Сотрудник недоступен');
    }else requireAdmin(db,actor,revision);
    must(isId(person)&&one(db,'SELECT id FROM person WHERE id=? AND archived=0',[person]),404,'Сотрудник недоступен');
    const raw=one(db,'SELECT id,login,state,person_id FROM lc81_account WHERE person_id=? AND bootstrap=0',[person]),a=raw&&account(db,raw.id),d=day(db),cfg=config(db);
    const v=a?sessionView(db,a,true):null;
    const grants=raw?rows(db,'SELECT * FROM lc81_grant WHERE account_id=? ORDER BY issued_at,id',[raw.id]).map(g=>{
     const x={...g,scope:JSON.parse(g.scope_json)},status=grantStatus(db,x,d,cfg.site),p=one(db,'SELECT revision,permissions_json FROM lc81_policy WHERE role_id=?',[g.role_id]);
     return {id:g.id,role_id:g.role_id,role:one(db,'SELECT name FROM business_role WHERE id=?',[g.role_id])?.name??'Архивная роль',scope:x.scope,unit:x.scope.unit_id?one(db,'SELECT name FROM org_unit WHERE id=?',[x.scope.unit_id])?.name??null:null,valid_from:g.valid_from,valid_to:g.valid_to,policy_revision:g.policy_revision,status,permissions:a&&status==='effective'&&p?.revision===g.policy_revision?JSON.parse(p.permissions_json):[]};
    }):[];
    return {day:d,account:raw??null,permissions:v?.permissions??[],workspace_actions:v?.workspace_actions??[],menu:v?.lc9_menu??null,...(isCleanLc9(db)?{navigation:v?.lc9_navigation??null}:{}),grants};
   });
  },
  lc9AccessRequests(actor,revision,manage=false){return read(db=>accessRequests(db,lc9AdminContext(db,checkedAccount(db,actor,revision)),manage))},
  lc9RequestAccess(actor,revision,f){return mutate(db=>requestAccess(db,lc9AdminContext(db,checkedAccount(db,actor,revision)),f))},
  lc9ChangeAccessRequest(actor,revision,f){return mutate(db=>{
   const c=lc9AdminContext(db,checkedAccount(db,actor,revision));
   return changeAccessRequest(db,c,f,{
    contextFor:id=>{const a=account(db,id);return a?lc9AdminContext(db,a):null},
    // These callbacks are only reachable after the server-owned request and
    // separate administrative capability have been rechecked, in this write.
    createAccount:input=>{must(canCreateConsoleLogin(db,c,input.person_id),403,'Учётная запись защищена или вне области администрирования');return createAccountRecord(db,actor,input,revision,true)},
    assignAccess:input=>assignAccessRecord(db,actor,input,revision,true)
   });
  })},
  lc9OwnOrgLinks(actor,revision){return read(db=>{const a=checkedAccount(db,actor,revision),d=day(db);must(a.person_id&&canReadPersonCard(db,security(db,a.id),a.id,a.person_id,d),403,'Личная карточка недоступна');return ownOrgLinks(db,a.person_id,d,config(db).site)})},
  createReference(actor,type,payload,revision){
   return mutate(db=>{
    requireAdmin(db,actor,revision);
    must(REFERENCE_CREATE_TYPES.includes(type),403,'Неизвестное действие');
    must(payload&&typeof payload==='object'&&!Array.isArray(payload),400,'Неверные поля');
    // Only QA references; no generic writes, imports or business events.
    if(type==='org_unit')must(payload.parent_id&&rootUnit(db,payload.parent_id)===config(db).site&&payload.kind!=='Предприятие',400,'Подразделение вне учебной площадки');
    if(type==='business_role'){
     must(!retiredTwiRole(payload),422,'Роль наставника выведена из эксплуатации');
     must(typeof payload.code==='string'&&!payload.code.toUpperCase().startsWith('LC81_'),400,'Системный код защищён');
    }
    if(type==='role_assignment'){
     must(payload.role_id!==config(db).admin,403,'Системный администратор защищён');
     must(roleRow(db,payload.role_id),422,'Роль неактивна или выведена из эксплуатации');
    }
    if(type==='person_assignment'){must(rootUnit(db,payload.unit_id)===config(db).site,400,'Подразделение вне учебной площадки');checkKnownShift(db,payload.unit_id,payload.shift_id,payload.valid_from,payload.valid_to??null)}
    let id;try{id=domainCreate(db,type,payload)}catch{throw new PilotError(422,'Запись не прошла доменную проверку')}
    audit(db,actor,'directory.create.'+type,id);return {id};
   });
  },
  createAccount(actor,input,revision){return mutate(db=>createAccountRecord(db,actor,input,revision))},
  // One explicit transaction: no partial employee/account/manager grants.
  provisionAccount(actor,input,revision){
   return mutate(db=>{
    requireAdmin(db,actor,revision);
    const withAccess=Object.hasOwn(input||{},'access');
    must(keys(input,['person_id','new_person','login','password','generate','manager',...(withAccess?['access']:[])])&&typeof input.manager==='boolean',400,'Неверные поля пользователя');
    if(withAccess)must(!input.manager&&keys(input.access,['role_id','scopes'])&&isId(input.access.role_id)&&Array.isArray(input.access.scopes)&&input.access.scopes.length>=1&&input.access.scopes.length<=2,400,'Неверный выбранный доступ');
    let id=input.person_id;
    if(id===null){
     must(keys(input.new_person,['employee_code','display_name','unit_id']),400,'Заполните сотрудника и подразделение');
     const d=day(db),a=account(db,actor);
     const result=applyDirectoryCommand(db,{type:'person',operation:'create',id:null,expected_revision:0,fields:input.new_person},{day:d,at:at(),site:config(db).site,read:(action,id)=>readFor(db,a,action,id,d),allows:(action,anchor,id)=>directoryAllowed(db,a,action,anchor,id,d),audit:(action,target)=>audit(db,actor,action,target)});
     id=result.id;
    }else must(input.new_person===null,400,'Выберите одного сотрудника');
    const result=createAccountRecord(db,actor,{person_id:id,login:input.login,password:input.password,generate:input.generate},revision);
    if(input.manager){
     // A deliberately selected manager gets the actual existing protected
     // manager policy, not a wildcard or silently upgraded old policy.
     assignAccessRecord(db,actor,{account_id:result.id,role_id:config(db).manager,scope:{kind:'unit_tree',unit_id:config(db).site},valid_to:null},revision);
    }
    if(withAccess){
     const cfg=config(db),p=rolePresetStatus(db,[cfg.admin,cfg.manager]).find(x=>x.role_id===input.access.role_id&&['ready','custom'].includes(x.status));
     must(p,422,'Выберите действующий рабочий профиль');
     const scopes=input.access.scopes,valid=scopes.every(s=>s&&typeof s==='object'&&(p.scope==='unit_tree'?keys(s,['kind','unit_id'])&&s.kind==='unit_tree':keys(s,['kind'])&&(s.kind===p.scope||p.scope==='assigned'&&s.kind==='self')));
     must(valid&&scopes.some(s=>s.kind===p.scope)&&new Set(scopes.map(x=>x.kind)).size===scopes.length,422,'Неверная область рабочего профиля');
     for(const scope of scopes)assignAccessRecord(db,actor,{account_id:result.id,role_id:p.role_id,scope,valid_to:null},revision);
    }
    return {...result,person_id:id,manager:input.manager};
   });
  },
  assignAccess(actor,input,revision){return mutate(db=>assignAccessRecord(db,actor,input,revision))},
  setState(actor,id,state,revision,expectedRevision=undefined){
   return mutate(db=>{
    requireAdmin(db,actor,revision);const a=one(db,'SELECT * FROM lc81_account WHERE id=?',[id]);
    must(a&&a.bootstrap!==1&&['active','blocked'].includes(state),403,'Защищённый аккаунт или неверное состояние');
    must(expectedRevision===undefined||a.credential_revision===expectedRevision,409,'Учётная запись изменилась');
    must(state!=='active'||activePerson(db,a.person_id)&&employment(db,a.person_id,day(db)).length===1,422,'Сначала зарегистрируйте действующее кадровое назначение');
    db.run('UPDATE lc81_account SET state=?,credential_revision=credential_revision+1 WHERE id=?',[state,id]);
    audit(db,actor,'account.'+state,id);return {id,state};
   });
  },
  changePassword(actor,revision,input){
   return mutate(db=>changeOwnPassword(db,checkedAccount(db,actor,revision),input,(k,id)=>audit(db,actor,k,id)));
  },
  resetPassword(actor,revision,input){
   return mutate(db=>{requireAdmin(db,actor,revision);return resetAccountPassword(db,input,(k,id)=>audit(db,actor,k,id))});
  },
  renameAccount(actor,revision,input){
   return mutate(db=>{requireAdmin(db,actor,revision);return renameAccount(db,input,(k,id)=>audit(db,actor,k,id))});
  },
  endRole(actor,revision,input){
   return mutate(db=>{requireAdmin(db,actor,revision);return endRole(db,input,{...siteClock(db),adminRole:config(db).admin,audit:(k,id)=>audit(db,actor,k,id)})});
  },
  endEmployment(actor,revision,input){
   return mutate(db=>{requireAdmin(db,actor,revision);return endEmployment(db,input,{...siteClock(db),audit:(k,id)=>audit(db,actor,k,id)})});
  },
  configureClock(actor,revision,input){
   return mutate(db=>{
    requireAdmin(db,actor,revision);must(keys(input,['zone','confirmed'])&&input.confirmed===true,400,'Подтвердите календарь предприятия');
    must(!siteClock(db).configured,409,'Часовой пояс уже установлен; изменение требует отдельной миграции');
    const zone=normalizeZone(input.zone);must(zone,422,'Укажите корректный IANA часовой пояс');
    db.run('INSERT INTO lc81_meta VALUES(?,?)',[SITE_ZONE_KEY,zone]);
    // The date boundary changes permission evaluation; require fresh sessions
    // without altering any historic domain record or role assignment.
    db.run('UPDATE lc81_account SET credential_revision=credential_revision+1 WHERE bootstrap=0');
    audit(db,actor,'site.clock.configure',config(db).site);return siteClock(db);
   });
  },
  installRolePresets(actor,input,revision){
   return mutate(db=>{
    requireAdmin(db,actor,revision);must(keys(input,['confirmed'])&&input.confirmed===true,400,'Подтвердите добавление недостающих ролей');
    const cfg=config(db),ids=installMissingRolePresets(db,[cfg.admin,cfg.manager],p=>domainCreate(db,'business_role',p),id=>audit(db,actor,'role.preset.install',id));
    return {created:ids.length};
   });
  },
  setPolicy(actor,input,revision){
   return mutate(db=>{
    requireAdmin(db,actor,revision);must(keys(input,['role_id','revision','permissions']),400,'Неверные поля политики');
    const {role_id,revision:policyRevision,permissions}=input;
    must(roleRow(db,role_id)&&role_id!==config(db).admin&&role_id!==config(db).manager&&!managedTemplate(db,role_id),403,'Системная или версионная политика защищена');
    const catalogue=policyCatalogue(db);
    must(Array.isArray(permissions)&&permissions.length<=catalogue.length&&new Set(permissions).size===permissions.length&&permissions.every(p=>catalogue.includes(p)),422,'Неизвестное право');
    must(validAdministrativePolicy(permissions),422,'Административный профиль нельзя смешивать с рабочими, подписными и финансовыми полномочиями в одной политике');
    const old=one(db,'SELECT revision FROM lc81_policy WHERE role_id=?',[role_id]);must(policyRevision===(old?.revision||0),409,'Политика изменилась');
    db.run('INSERT INTO lc81_policy VALUES(?,?,?) ON CONFLICT(role_id) DO UPDATE SET revision=excluded.revision,permissions_json=excluded.permissions_json',[role_id,policyRevision+1,JSON.stringify([...permissions].sort())]);
    audit(db,actor,'policy.update',role_id);return {revision:policyRevision+1};
   });
  },
  grant(actor,input,revision){return mutate(db=>grantRecord(db,actor,input,revision))},
  revoke(actor,id,revision){
   return mutate(db=>{
    requireAdmin(db,actor,revision);must(one(db,"SELECT id FROM lc81_grant WHERE id=? AND state='active'",[id]),404,'Назначение не найдено');
    db.run("UPDATE lc81_grant SET state='revoked',revoked_at=? WHERE id=?",[at(),id]);audit(db,actor,'grant.revoke',id);return {id};
   });
  },
  readResource(actor,action,id){return read(db=>{
   const a=account(db,actor);if(!a)return null;
   const d=day(db),v=SHARED_LIBRARY_READS.includes(action)?libraryAccess(db,a,d).read(action,id):readFor(db,a,action,id,d);
   return v?projectView(db,a,action,v.data,day(db)):null;
  })},
  listResources(actor,action){return read(db=>{
   const a=account(db,actor);must(a,401,'Необходим вход');const d=day(db),shared=SHARED_LIBRARY_READS.includes(action),access=shared?libraryAccess(db,a,d):null;
   must(READ_ACTIONS.includes(action)&&(shared?access.permissions:permissionsFor(db,a)).includes(action),404,'Раздел недоступен');
   if(['person.read_directory','person.read_basic'].includes(action)){
    const entry=staffEntries(db,a,action,d);
    return entry.items.map(row=>staffView(db,a,action,d,entry,row));
   }
   const table=RESOURCE_TABLES[action];
   return rows(db,'SELECT id FROM '+table+' ORDER BY id').map(({id})=>shared?access.read(action,id):readFor(db,a,action,id,d)).filter(Boolean).map(v=>projectView(db,a,action,v.data,d));
  })},
  staffPage(actor,{page=1,limit=50,q='',unit=''}={}){
   return read(db=>{
    const a=account(db,actor);must(a,401,'Необходим вход');
    must(permissionsFor(db,a).includes('person.read_directory'),404,'Справочник недоступен');
    must(Number.isSafeInteger(page)&&page>=1&&page<=1000000&&Number.isSafeInteger(limit)&&limit>=1&&limit<=100&&typeof q==='string'&&q.length<=120&&typeof unit==='string'&&(unit===''||isId(unit)),400,'Некорректные параметры страницы');
    const d=day(db),action='person.read_directory',entry=staffEntries(db,a,action,d);
    // Filter only records already authorized for this account; even totals
    // and search misses must not reveal out-of-scope persons.
    let members=null;
    if(unit){
     must(readFor(db,a,'org.read',unit,d),404,'Подразделение недоступно');
     members=new Set(rows(db,"SELECT person_id FROM person_assignment WHERE unit_id=? AND valid_from<=? AND (valid_to IS NULL OR valid_to>=?)",[unit,d,d]).map(x=>x.person_id));
    }
    const norm=v=>String(v??'').normalize('NFC').toLocaleLowerCase('ru-RU'),query=norm(q.trim());
    const filtered=entry.items.filter(x=>(!members||members.has(x.id))&&(!query||[x.employee_code,x.display_name,x.unit,x.position].some(v=>norm(v).includes(query))));
    filtered.sort((x,y)=>String(x.display_name).localeCompare(String(y.display_name),'ru')||String(x.employee_code).localeCompare(String(y.employee_code),'ru')||x.id.localeCompare(y.id));
    const total=filtered.length,page_count=Math.max(1,Math.ceil(total/limit)),actual=Math.min(page,page_count);
    return {items:filtered.slice((actual-1)*limit,actual*limit).map(row=>staffView(db,a,action,d,entry,row)),page:actual,limit,total,page_count,accessible:entry.items.length};
   });
  },
  trainingOptions(actor,revision,operationId=null){return read(db=>trainingOptions(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),operationId))},
  async createTraining(actor,revision,input){
   const resolved=read(db=>resolveTrainingCreate(db,input,trainingAccess(db,checkedAccount(db,actor,revision),day(db))));
   try{await verifyDomainEvents([{id:uuid(),entity_type:'training_assignment',entity_id:uuid(),operation:'create',expected_revision:0,payload:resolved.payload,occurred_at:at()}],ref=>readFile(ref))}
   catch(e){throw new PilotError(422,'Проверьте исходный СОП, актуальный план TWI и методику: '+String(e.message||'ошибка').split('\n')[0].slice(0,200))}
   return mutate(db=>{
    const access=trainingAccess(db,checkedAccount(db,actor,revision),day(db)),next=resolveTrainingCreate(db,input,access);
    must(next.source.sha256===resolved.source.sha256&&JSON.stringify(next.payload)===JSON.stringify(resolved.payload)&&next.scenario===resolved.scenario&&next.rapidConfirm===resolved.rapidConfirm&&JSON.stringify(next.matrixBasis)===JSON.stringify(resolved.matrixBasis),409,'Назначение изменилось при проверке');
    const created=createTraining(db,next,access);
    if(Object.hasOwn(input,'familiarization_id'))linkFamiliarizationTraining(db,access,input,created.id);
    return created;
   });
  },
  changeTraining(actor,revision,input,workplaceId=null){return mutate(db=>{const account=checkedAccount(db,actor,revision),a=trainingAccess(db,account,day(db));checkWorkplaceWrite(db,account,a,workplaceId,'training',input?.id,{current:!['cancel','reschedule'].includes(input?.command)});return changeTraining(db,input,a)})},
  matrixTrainingCandidates(actor,revision,unit=null,page=0){return read(db=>matrixTrainingCandidates(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),unit,page))},
  monthlyMatrixNeeds(actor,revision,id,page=0){return read(db=>monthlyMatrixNeeds(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),id,page))},
  async createMonthlyMatrixBatch(actor,revision,f){
   must(f&&Object.keys(f).length===1&&Array.isArray(f.inputs)&&f.inputs.length>=1&&f.inputs.length<=40&&f.inputs.every(i=>i&&i.scenario==='development'&&i.matrix_basis?.kind==='monthly'&&isId(i.trainee_id)&&isId(i.skill_id))&&new Set(f.inputs.map(i=>i.trainee_id+':'+i.skill_id)).size===f.inputs.length&&new Set(f.inputs.map(i=>i.matrix_basis.matrix_id)).size===1,400,'Выберите от 1 до 40 уникальных ячеек одного месячного листа');
   const resolve=db=>{
    const a=trainingAccess(db,checkedAccount(db,actor,revision),day(db));
    a.monthlyTrainingContext=monthlyMatrixTrainingContext(db,a,f.inputs[0].matrix_basis.matrix_id);
    return {a,items:f.inputs.map(i=>resolveTrainingCreate(db,i,a))};
   };
   const first=read(db=>resolve(db).items);
   try{await verifyDomainEvents(first.map(x=>({id:uuid(),entity_type:'training_assignment',entity_id:uuid(),operation:'create',expected_revision:0,payload:x.payload,occurred_at:at()})),ref=>readFile(ref))}
   catch(e){throw new PilotError(422,'Проверьте исходные СОП и планы TWI: '+String(e.message||'ошибка').split('\n')[0].slice(0,200))}
   return mutate(db=>{
    const next=resolve(db);must(JSON.stringify(next.items)===JSON.stringify(first),409,'Основания или полномочия изменились; обновите подбор');
    return {items:next.items.map(x=>createTraining(db,x,next.a))};
   });
  },
  productionPlans(actor,revision){return read(db=>productionPlans(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db))))},
  productionPlanApprovalDetail(actor,revision,{id,stage,grant_id=null}){return read(db=>{
   const a=checkedAccount(db,actor,revision),base=trainingAccess(db,a,day(db));
   must(isCleanLc9(db),404,'Личное согласование состава недоступно');
   const access=grant_id===null?base:shiftPlanAccess(db,lc9AdminContext(db,a),base,grant_id);
   must(access,404,'Полномочие согласующего изменилось');
   return productionPlanApprovalDetail(db,access,id,stage);
  })},
  productionOverview(actor,revision,f){return read(db=>productionOverview(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f))},
  createProductionPlan(actor,revision,input){return mutate(db=>createProductionPlan(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),input))},
  approveProductionPlan(actor,revision,input){return mutate(db=>approveProductionPlan(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),input))},
  saveInstructionDraft(actor,revision,input,workplaceId=null){return mutate(db=>{const account=checkedAccount(db,actor,revision),a=trainingAccess(db,account,day(db));checkWorkplaceWrite(db,account,a,workplaceId,'training',input?.id,{current:true});return saveInstructionDraft(db,a,input)})},
  recordInstructionProtocol(actor,revision,input,workplaceId=null){return mutate(db=>{const account=checkedAccount(db,actor,revision),a=trainingAccess(db,account,day(db));checkWorkplaceWrite(db,account,a,workplaceId,'training',input?.id,{current:true});return recordInstructionProtocol(db,a,input)})},
  recordAssessmentResult(actor,revision,input,workplaceId=null){return mutate(db=>{const account=checkedAccount(db,actor,revision),a=trainingAccess(db,account,day(db));checkWorkplaceWrite(db,account,a,workplaceId,'training',input?.id,{current:true});return recordAssessmentResult(db,a,input)})},
  trainingDetail(actor,revision,id,workplaceId=null){return read(db=>{const account=checkedAccount(db,actor,revision),d=day(db),a=trainingAccess(db,account,d),item=workplaceId!==null?requireWorkplaceWork(db,workplaceAccess(db,account,d),a,workplaceId,'training',id):null;return {...trainingDetail(db,a,id),forms:documentLinks(db,a,id,["training_plan","journal"]),...(item?{workplace_work:item}:{})}})},
  trainingSop(actor,revision,id,workplaceId=null){return read(db=>{const account=checkedAccount(db,actor,revision),d=day(db),a=trainingAccess(db,account,d);if(workplaceId!==null)requireWorkplaceWork(db,workplaceAccess(db,account,d),a,workplaceId,'training',id);return trainingSop(db,a,id)})},
  developmentOptions(actor,revision){return read(db=>developmentOptions(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db))))},
  createDevelopment(actor,revision,input){return mutate(db=>createDevelopment(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),input))},
  developmentDetail(actor,revision,id){return read(db=>developmentDetail(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),id))},
  changeDevelopment(actor,revision,input){return mutate(db=>changeDevelopment(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),input))},
  developmentFromMatrix(actor,revision,input){return mutate(db=>developmentFromMatrix(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),input))},
  bankOptions(actor,revision){return read(db=>bankOptions(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db))))},
  bankDetail(actor,revision,id){return read(db=>{const a=trainingAccess(db,checkedAccount(db,actor,revision),day(db));return {...bankDetail(db,a,id),forms:documentLinks(db,a,id,["bank"])}})},
  saveBank(actor,revision,input){return mutate(db=>saveBank(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),input))},
  assistantRecords(actor,revision,kind){return read(db=>{const user=checkedAccount(db,actor,revision),d=day(db);return assistantRecords(db,assistantAccess(db,user,d),kind,id=>cardAllowed(db,user,id,d))})},
  assistantOptions(actor,revision){return read(db=>assistantOptions(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db))))},
  assistantContext(actor,revision,f){return read(db=>{const user=checkedAccount(db,actor,revision),d=day(db);return assistantContext(db,assistantAccess(db,user,d),f,id=>cardAllowed(db,user,id,d))})},
  assistantRequest(actor,revision,f){return read(db=>{const user=checkedAccount(db,actor,revision),d=day(db);return assistantRequest(db,assistantAccess(db,user,d),f,id=>cardAllowed(db,user,id,d))})},
  plannedPracticalOptions(actor,revision,id){return read(db=>plannedPracticalOptions(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),id))},
  submitPlannedPractical(actor,revision,f){return mutate(db=>submitPlannedPractical(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f))},
  plannedAuditList(actor,revision){return read(db=>plannedAuditList(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db))))},
  plannedAuditOptions(actor,revision,id,place=null){return read(db=>{
   const user=checkedAccount(db,actor,revision),a=trainingAccess(db,user,day(db));
   if(place!==null)requireWorkplaceWork(db,workplaceAccess(db,user,a.day),a,place,'audit',id);
   return plannedAuditOptions(db,a,id);
  })},
  savePlannedAuditDraft(actor,revision,f){return mutate(db=>{
   const user=checkedAccount(db,actor,revision),a=trainingAccess(db,user,day(db));
   if(f?.workplace_id!==null&&isId(f?.workplace_id))requireWorkplaceWork(db,workplaceAccess(db,user,a.day),a,f.workplace_id,'audit',f.schedule_id);
   return savePlannedAuditDraft(db,a,f);
  })},
  submitPlannedAudit(actor,revision,f){return mutate(db=>{
   const user=checkedAccount(db,actor,revision),a=trainingAccess(db,user,day(db));
   return submitPlannedAudit(db,a,f,()=>{if(f.workplace_id!==null)requireWorkplaceWork(db,workplaceAccess(db,user,a.day),a,f.workplace_id,'audit',f.schedule_id)});
  })},
  installMentorMethod(actor,revision,input){return mutate(db=>installMentorMethod(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),input))},
  selfPlanOptions(actor,revision){return read(db=>selfPlanOptions(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db))))},
  createSelfPlan(actor,revision,input){return mutate(db=>createSelfPlan(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),input))},
  listSelfPlans(actor,revision,person=null){return read(db=>listSelfPlans(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),person))},
  selfPlanDetail(actor,revision,id){return read(db=>selfPlanDetail(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),id))},
  saveSelfDraft(actor,revision,input){return mutate(db=>saveSelfDraft(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),input))},
  submitSelfPlan(actor,revision,input){return mutate(db=>submitSelfPlan(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),input))},
  reviewSelf(actor,revision,input){return mutate(db=>reviewSelf(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),input))},
  setSelfReviewer(actor,revision,input){return mutate(db=>setSelfReviewer(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),input))},
  voidAudit(actor,revision,input){return mutate(db=>voidAudit(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),input))},
  qualityDetail(actor,revision,kind,id){return read(db=>{const a=trainingAccess(db,checkedAccount(db,actor,revision),day(db));return {...qualityDetail(db,a,kind,id),forms:documentLinks(db,a,id,[kind])}})},
  taskOptions(actor,revision,source){return read(db=>taskOptions(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),source))},
  createTask(actor,revision,input){return mutate(db=>createTask(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),input))},
  taskDetail(actor,revision,id){return read(db=>{const a=checkedAccount(db,actor,revision),d=day(db),v=remarkAccess(db,a,d),t=taskDetail(db,v,id),source=remarkForTask(db,v,id);return source?{...t,source:'Замечание сотрудника',remark_id:source}:t})},
  remarkRoutingAdmin(actor,revision,unit=null){return read(db=>remarkRoutingAdmin(db,remarkAdminAccess(db,requireAdmin(db,actor,revision)),unit))},
  setRemarkRouting(actor,revision,f){return mutate(db=>setRemarkRouting(db,remarkAdminAccess(db,requireAdmin(db,actor,revision)),f))},
  remarkList(actor,revision){return read(db=>remarkList(db,remarkAccess(db,checkedAccount(db,actor,revision),day(db))))},
  remarkDetail(actor,revision,id,assignment=null){return read(db=>remarkDetail(db,remarkAccess(db,checkedAccount(db,actor,revision),day(db)),id,assignment))},
  assignRemark(actor,revision,f){return mutate(db=>assignRemark(db,remarkAccess(db,checkedAccount(db,actor,revision),day(db)),f))},
  remarkPhoto(actor,revision,id){return read(db=>remarkPhoto(db,remarkAccess(db,checkedAccount(db,actor,revision),day(db)),id,ref=>readRemarkPhotoFile(dataDir,ref)))},
  beginRemark(actor,revision,f,resume=false){return mutate(db=>beginRemark(db,remarkAccess(db,checkedAccount(db,actor,revision),day(db)),f,resume))},
  submitRemark(actor,revision,f){
   let pending=null;
   return mutate(db=>submitRemark(db,remarkAccess(db,checkedAccount(db,actor,revision),day(db)),f,(photo,existing)=>{pending={photo,existing}}),
    async()=>{if(pending)await persistRemarkPhoto(dataDir,pending.photo,pending.photo.bytes,write,{existing:pending.existing})});
  },
  changeRemark(actor,revision,f){return mutate(db=>changeRemark(db,remarkAccess(db,checkedAccount(db,actor,revision),day(db)),f))},
  changeTask(actor,revision,input){return mutate(db=>changeTask(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),input))},
  mentorWorkspace(actor,revision){return read(db=>{const a=checkedAccount(db,actor,revision),d=day(db);return mentorWorkspace(db,trainingAccess(db,a,d),id=>cardAllowed(db,a,id,d))})},
  instructorAnnual(actor,revision,filter){return read(db=>instructorAnnualView(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),filter))},
  changeInstructorStatus(actor,revision,input){return mutate(db=>changeInstructorStatus(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),input))},
  mentorOptions(actor,revision,kind){return read(db=>mentorOptions(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),kind))},
  changeMentor(actor,revision,input){return mutate(db=>changeMentor(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),input))},
  calendarWorkspace(actor,revision,query){return read(db=>{
   const a=checkedAccount(db,actor,revision),d=day(db),access=trainingAccess(db,a,d),approval=approvalAccess(db,a,d),id=query.person_id||null;
   if(isCleanLc9(db)&&query.mode==='calendar'&&!id)Object.assign(access,calendarFilterAccess(db,a,access));
   const own=query.mode==='plan'&&(!id||id===a.person_id),native=workspaceActions(db,access,a.bootstrap===1).includes('plan.read');
   const personal=own&&(native||sopPersonalPlanAvailable(db,approval,access));
   if(id)must(isId(id)&&cardAllowed(db,a,id,d)&&(personal||access.permissions.includes('calendar.read')),404,'План сотрудника недоступен');
   let result;
   if(personal&&!native&&access.permissions.some(k=>['lc9.shift.read','lc9.leadership.read'].includes(k))){
    result=calendarWorkspace(db,{...access,personalTaskPlan:true},{...query,person_id:id});
   }else if(personal&&!native){
    must(planDate(query.from)&&planDate(query.to)&&query.from<=query.to&&Date.parse(query.to)-Date.parse(query.from)<=366*86400000,400,'Выберите период не более года');
    result={day:access.day,from:query.from,to:query.to,mode:'plan',items:[],can_plan:false};
   }else result=calendarWorkspace(db,access,{...query,person_id:id});
   const extra=familiarizationCalendar(db,approval,access,{...query,person_id:id},personal),decisions=personal?approvalPlanItems(db,approval,{...query,person_id:id}):[];
   const reviews=sopReviewCalendar(db,access,approval,{...query,person_id:id},personal),matrices=matrixPlanItems(db,access,{...query,person_id:id},personal);
   const shiftContexts=personal&&isCleanLc9(db)&&access.permissions.includes('lc9.shift.approve')?shiftWorkspaceGrants(db,lc9AdminContext(db,a)).filter(x=>x.can_plan).map(x=>shiftPlanAccess(db,lc9AdminContext(db,a),access,x.grant_id)).filter(Boolean):[];
   const planDecisions=personal?productionPlanApprovalItems(db,access,shiftContexts,{...query,person_id:id}):[];
   const remarks=personal?remarkPlanItems(db,remarkAccess(db,a,d),{...query,person_id:id}):[];
   return {...result,...(access.calendarFilter?{calendar_contexts:access.calendar_contexts}:{}),...selfPlanVisibility(db,access,id),can_see_approvals:personal&&access.permissions.some(k=>['sop.approval.safety','sop.approval.engineering','sop.approval.twi','training.approve_responsible','training.approve_head','lc9.shift.approve'].includes(k)),can_see_director_approval:personal&&access.permissions.includes('sop.approval.director'),items:[...result.items,...extra,...decisions,...reviews,...matrices,...planDecisions,...remarks].sort((a,b)=>Number(b.overdue)-Number(a.overdue)||String(a.date??'9999-12-31').localeCompare(String(b.date??'9999-12-31'))||a.key.localeCompare(b.key))};
  })},
  calendarOptions(actor,revision,type,sourceId=null){return read(db=>calendarOptions(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),type,sourceId))},
  calendarDetail(actor,revision,id,workplaceId=null){return read(db=>{const account=checkedAccount(db,actor,revision),d=day(db),a=trainingAccess(db,account,d),item=workplaceId!==null?requireWorkplaceWork(db,workplaceAccess(db,account,d),a,workplaceId,'audit',id):null;return {...calendarDetail(db,a,id),...(item?{workplace_work:item}:{})}})},
  createSchedule(actor,revision,input){return mutate(db=>createSchedule(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),input))},
  changeSchedule(actor,revision,input,workplaceId=null){return mutate(db=>{const account=checkedAccount(db,actor,revision),a=trainingAccess(db,account,day(db));checkWorkplaceWrite(db,account,a,workplaceId,'audit',input?.id);return changeSchedule(db,a,input)})},
  centerOptions(actor,revision,kind){return read(db=>{
   const account=checkedAccount(db,actor,revision),result=centerOptions(db,trainingAccess(db,account,day(db)),kind);
   if(kind!=='analytics.read'||!isCleanLc9(db))return result;
   const nav=sessionView(db,account).lc9_navigation,assigned=nav?.dashboard_assignments?.['center.read'];
   if(!assigned?.grant_id)return {...result,profile_state:assigned?.status??'none'};
   const c=lc9AdminContext(db,account),choice=roleDashboardOptions(db,c).choices.find(x=>!x.leadership&&x.grant_id===assigned.grant_id);
   if(!choice)return result;
   const preferred=roleAnalyticsScope(db,c,choice);
   if(!preferred)return result;
   const chief=choice.profile==='LC81_TWI_CHIEF_ENGINEER',rootAvailable=result.units.some(x=>x.id===preferred.root_id);
   return {...result,...(chief&&rootAvailable?{default_unit:preferred.root_id}:{}),profile_scope:{grant_id:choice.grant_id,profile:choice.profile,label:preferred.label,root_id:preferred.root_id,unit_ids:choice.units.map(x=>x.id),service_default:chief&&rootAvailable}};
  })},
  roleDashboardOptions(actor,revision){return read(db=>roleDashboardOptions(db,lc9AdminContext(db,checkedAccount(db,actor,revision))))},
  roleDashboardView(actor,revision,scope,analysis=false){return read(db=>{const a=checkedAccount(db,actor,revision);return roleDashboardView(db,{...lc9AdminContext(db,a),approval:approvalAccess(db,a,day(db))},scope,analysis)})},
  roleDashboardEvidence(actor,revision,scope,section,status,person,offset,unitFilter='',analysis=false){return read(db=>{const a=checkedAccount(db,actor,revision);return roleDashboardEvidence(db,{...lc9AdminContext(db,a),approval:approvalAccess(db,a,day(db))},scope,section,status,person,offset,unitFilter,analysis)})},
  historyOptions(actor,revision){return read(db=>historyOptions(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db))))},
  historyList(actor,revision,offset){return read(db=>historyList(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),offset))},
  historyDetail(actor,revision,id){return read(db=>historyDetail(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),id))},
  historyArchive(actor,revision,id){return read(db=>historyArchive(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),id))},
  async previewHistory(actor,revision,f){
   must(keys(f,['raw','offset']),400,'Неверный запрос предпросмотра');
   const snapshot=read(db=>{assertImport(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)));return openDb(SQL,bytesOf(db),{upgrade:false})});
   try{const access=trainingAccess(snapshot,checkedAccount(snapshot,actor,revision),day(snapshot)),plan=await loadHistoryPlan(snapshot,access,f.raw),result=historyPreview(snapshot,access,plan,f.offset);
    read(db=>assertImport(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db))));return result;
   }finally{snapshot.close()}
  },
  async importHistory(actor,revision,f){
   must(keys(f,['raw','token','selected','metadata','archive_hash']),400,'Неверный запрос импорта');
   const snapshot=read(db=>{assertImport(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)));return openDb(SQL,bytesOf(db),{upgrade:false})});
   let prepared;
   try{const access=trainingAccess(snapshot,checkedAccount(snapshot,actor,revision),day(snapshot)),plan=await loadHistoryPlan(snapshot,access,f.raw);prepared=await buildHistoryEvents(snapshot,access,f,plan)}
   finally{snapshot.close()}
   return mutate(db=>commitHistory(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f.raw,prepared));
  },
  subjectOptions(actor,revision,kind=null,sopKind='sop_evaluation'){return read(db=>subjectOptions(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),kind,sopKind))},
  subjectReport(actor,revision,f){return read(db=>subjectReport(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f))},
  exportSubject(actor,revision,f){
   let result;return mutate(db=>{result=subjectWorkbook(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f);return result},async()=>{await serializeForm(result)});
  },
  async frvReport(actor,revision,id){
   const descriptor=db=>{const user=checkedAccount(db,actor,revision);subjectOptions(db,trainingAccess(db,user,day(db)),'frv');return detailDescriptor(db,'frv.read_summary',id,libraryAccess(db,user,day(db)))};
   const desc=read(descriptor),data=await checkedLibrarySource(desc,readFile);
   return read(db=>{must(descriptor(db).source.sha256===desc.source.sha256,409,'Исходник ФРВ изменился');return frvReportDetail(data.raw,id)});
  },
  centerWorkspace(actor,revision,kind,scope){return read(db=>{
   const user=checkedAccount(db,actor,revision),d=day(db),base=centerWorkspace(db,trainingAccess(db,user,d),kind,scope),extra=familiarizationMetrics(db,approvalAccess(db,user,d),scope);
   if(!extra.length)return base;
   const overdue=extra.find(x=>x.id==='lc83_familiarization_overdue');
   return {...base,metrics:[...base.metrics,...extra.map(({evidence,...m})=>m)],relations:[...base.relations,{from:'lc83_familiarization_pending',to:'lc83_familiarization_overdue',kind:'subset',label:'Подмножество'}],attention:kind==='center.read'&&overdue.value?[...base.attention,{id:overdue.id,group:'Внедрение СОП',priority:'review',label:overdue.label,basis:overdue.rules,advice:'Откройте карточку СОП и проверьте персональные ознакомления.',count:overdue.value,records:overdue.evidence.slice(0,20),scope}]:base.attention};
  })},
  metricEvidence(actor,revision,kind,scope,id,offset){return read(db=>{
   const user=checkedAccount(db,actor,revision),d=day(db),access=trainingAccess(db,user,d);
   if(!familiarizationMetricId(id))return metricEvidence(db,access,kind,scope,id,offset);
   centerWorkspace(db,access,kind,scope);
   must(Number.isSafeInteger(offset)&&offset>=0,400,'Неверная страница');
   const m=familiarizationMetrics(db,approvalAccess(db,user,d),scope).find(x=>x.id===id);
   must(m,404,'Показатель недоступен');
   const {evidence,...view}=m;return {...view,total:evidence.length,offset,items:evidence.slice(offset,offset+50)};
  })},
  roiFactQueue(actor,revision,mode,offset){return read(db=>roiFactQueue(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),mode,offset))},
  roiOptions(actor,revision){return read(db=>roiOptions(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db))))},
  roiDetail(actor,revision,id){return read(db=>roiDetail(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),id))},
  createRoi(actor,revision,input){return mutate(db=>createRoi(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),input))},
  changeRoi(actor,revision,input){return mutate(db=>changeRoi(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),input))},
  roiTwiOptions(actor,revision,id){return read(db=>roiTwiOptions(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),id))},
  previewRoiTwi(actor,revision,input){return read(db=>previewRoiTwi(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),input))},
  async measureRoi(actor,revision,input){
   const descriptor=read(db=>{
    const account=checkedAccount(db,actor,revision),d=day(db),ctx=roiMeasureContext(db,trainingAccess(db,account,d),input);
    return ctx.r.study_id?detailDescriptor(db,'frv.read_summary',ctx.r.study_id,libraryAccess(db,account,d)):null;
   });
   const verified=descriptor?await checkedLibrarySource(descriptor,readFile):null;
   // The mutation resolves the record, permissions, CAS, verified source
   // identity and current effective action evidence again after file I/O.
   return mutate(db=>measureRoi(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),input,verified));
  },
  competencyOptions(actor,revision,kind,personId=null,skillId=null){return read(db=>competencyOptions(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),kind,personId,skillId))},
  competencyChange(actor,revision,input){return mutate(db=>competencyChange(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),input))},
  assessmentDetail(actor,revision,id){return read(db=>{const a=trainingAccess(db,checkedAccount(db,actor,revision),day(db));return {...assessmentDetail(db,a,id),forms:documentLinks(db,a,id,["practical"])}})},
  suggestMatrix(actor,revision,input){return read(db=>suggestMatrix(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),input))},
  matrixOverviewOptions(actor,revision){return read(db=>matrixOverviewOptions(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db))))},
  matrixOverview(actor,revision,f){return read(db=>{const a=checkedAccount(db,actor,revision),d=day(db);return matrixOverview(db,trainingAccess(db,a,d),f,id=>cardAllowed(db,a,id,d))})},
  matrixAssessmentHistory(actor,revision,personId,skillId,offset){return read(db=>matrixAssessmentHistory(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),personId,skillId,offset))},
  profileOptions(actor,revision){return read(db=>profileOptions(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db))))},
  professionProfile(actor,revision,profession,scale,effective){return read(db=>professionProfile(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),profession,scale,effective))},
  saveProfessionProfile(actor,revision,f){return mutate(db=>saveProfessionProfile(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f))},
  matrixInfo(actor,revision,unit=null,baseOn=null,filters={}){return read(db=>{const a=trainingAccess(db,checkedAccount(db,actor,revision),day(db));return matrixInfo(db,a,unit,baseOn??a.day,filters)})},
  matrixPeriods(actor,revision,unit=null,month=null){return read(db=>matrixPeriods(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),unit,month))},
   matrixPeriodById(actor,revision,id){return read(db=>matrixPeriodById(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),id))},
   matrixCalendar(actor,revision,from,to){return read(db=>{
    const a=checkedAccount(db,actor,revision),c=trainingAccess(db,a,day(db));
    must(a.bootstrap===1||c.permissions.includes('matrix.read')&&c.permissions.includes('org.read'),403,'Календарь матриц недоступен');
    return matrixCalendarView(db,siteClock(db),from,to,a.bootstrap===1);
   })},
   changeMatrixCalendar(actor,revision,f){return mutate(db=>{
    requireAdmin(db,actor,revision);return changeMatrixCalendar(db,siteClock(db),actor,f,(action,target)=>audit(db,actor,action,target));
   })},
   changeMatrixResponsible(actor,revision,f){return mutate(db=>changeMatrixResponsible(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f))},
  prepareMatrixPeriod(actor,revision,f){return mutate(db=>prepareMatrixPeriod(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f))},
  editMatrixPeriod(actor,revision,f){return mutate(db=>editMatrixPeriod(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f))},
  confirmMatrixPeriod(actor,revision,f){return mutate(db=>confirmMatrixPeriod(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f))},
  matrixPeriodRevisionPreview(actor,revision,f){return read(db=>matrixPeriodRevisionPreview(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f))},
  reviseMatrixPeriod(actor,revision,f){return mutate(db=>reviseMatrixPeriod(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f))},
  matrixPeriodCorrectionPreview(actor,revision,f){return read(db=>matrixPeriodCorrectionPreview(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f))},
  correctMatrixPeriod(actor,revision,f){return mutate(db=>correctMatrixPeriod(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f))},
  matrixLayoutOptions(actor,revision,unit,month){return read(db=>matrixLayoutOptions(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),unit,month))},
  saveMatrixLayout(actor,revision,f){return mutate(db=>saveMatrixLayout(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f))},
  archiveMatrixLayout(actor,revision,f){return mutate(db=>archiveMatrixLayout(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f))},
  applyMatrixLayout(actor,revision,f){return mutate(db=>applyMatrixLayout(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f))},
  matrixPeriodRuleOptions(actor,revision,unit,month){return read(db=>matrixPeriodRuleOptions(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),unit,month))},
  changeMatrixPeriodRule(actor,revision,f){return mutate(db=>changeMatrixPeriodRule(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f))},
  scopedMatrix(actor,revision,f){return read(db=>{const a=checkedAccount(db,actor,revision);return scopedMatrix(db,lc9AdminContext(db,a),trainingAccess(db,a,day(db)),f)})},
  // Process-only: the same unique draft constructor as the manual route.
  async runMatrixPeriodBackground(){
   const result={prepared:0,deferred:0};
   if(process.env.LC81_SCHEDULER_DISABLED==='1'||process.env.LC9_MATRIX_BACKGROUND_ENABLED==='0')return result;
   const lead=Number(process.env.LC9_MATRIX_PREPARE_WEEKDAYS??3);
   must(Number.isSafeInteger(lead)&&lead>=0&&lead<=15,503,'Неверный срок фоновой подготовки матриц');
   const candidates=read(db=>dueMatrixPeriods(db,siteClock(db),lead));
   if(candidates.length)try{result.prepared=await mutate(db=>prepareDueMatrixPeriods(db,siteClock(db),candidates,lead))}catch(e){if(e instanceof PilotError&&e.status===429)result.deferred++;else throw e}
   return result;
  },
  saveMatrix(actor,revision,input){return mutate(db=>saveMatrix(db,input,trainingAccess(db,checkedAccount(db,actor,revision),day(db))))},
  retireMatrix(actor,revision,input){return mutate(db=>retireMatrix(db,input,trainingAccess(db,checkedAccount(db,actor,revision),day(db))))},
  matrixDetail(actor,revision,id,filters={}){return read(db=>{const user=checkedAccount(db,actor,revision),d=day(db),a=trainingAccess(db,user,d),v=matrixDetail(db,a,id,filters);return {...v,roster:v.roster.map(row=>({...row,can_card:cardAllowed(db,user,row.person_id,d)})),forms:v.view.filtered?[]:documentLinks(db,a,id,["matrix"]),slice_export_token:matrixSliceToken(db,a,v),can_plan_monthly:canPlanMonthly(a,v)}})},
  personCard(actor,revision,id){return read(db=>{
   const a=checkedAccount(db,actor,revision),d=day(db),access=trainingAccess(db,a,d),v=libraryAccess(db,a,d);
   must(cardAllowed(db,a,id,d),404,'Карточка сотрудника недоступна');
   const canTwiReport=access.permissions.includes('analytics.read')&&subjectOptions(db,access).reports.some(r=>r.id==='twi_effect');
   const canPlan=a.person_id===id&&workspaceActions(db,access,a.bootstrap===1).includes('plan.read')||access.permissions.includes('calendar.read');
   const card=personCard(db,access,id,i=>cardAllowed(db,a,i,d),{libraryRead:v.read,canTwiReport,canPlan}),approval=approvalAccess(db,a,d);
   card.can_self_plans=selfPlanVisibility(db,access,id).can_self_plans;
   card.organisation=personOrganisation(db,access,id,config(db).site,(action,rid)=>readManagerProjection(db,config(db).site,action,rid,d));
    if(approval.personId){
     const f=familiarizationList(db,approval,{kind:'visible',person_id:id},false);
     card.familiarization_total=f.total;
     if(f.total)card.sections.push({action:'sop.familiarization',title:'Ознакомление с редакциями СОП',items:f.items.map(x=>({id:x.id,revision_id:x.revision_id,code:x.code,title:x.title,version_no:x.version_no,state:x.state_label,assigned_on:x.assigned_on,due_on:x.due_on,confirmed_on:x.confirmed_at?.slice(0,10)??null,can_open:x.can_open}))});
    }
    return card;
  })},
  libraryInfo(actor,kind){
   return read(db=>{
    const a=account(db,actor);must(a&&['sop','frv'].includes(kind),404,'Раздел недоступен');
    return libraryOptions(db,a,kind,day(db));
   });
  },
  editorAiAccess(actor,revision,input){
   return read(db=>{
    const a=checkedAccount(db,actor,revision);
    if(unboundLibraryContext(input)){must(libraryOptions(db,a,input.kind,day(db)).can_prepare,403,'Редактор недоступен');return true}
    resolveCtx(db,actor,revision,input);return true;
   });
  },
  revisionFrvOptions(actor,revision,id){return read(db=>{
   const a=checkedAccount(db,actor,revision),v=libraryAccess(db,a,day(db));
   must(isId(id)&&v.read('sop.read_history',id),403,'Редакция недоступна');
   const row=one(db,"SELECT d.id,d.operation_id FROM document_revision r JOIN document d ON d.id=r.document_id WHERE r.id=? AND d.kind='sop' AND d.archived=0",[id]);
   must(row,403,'Редакция недоступна');
   resolveLibraryContext(db,{kind:'sop',command:'revise',id:row.id,revision_id:id,operation_id:row.operation_id,origin_id:null,origin_revision:null},v);
   // List only authorized studies of this operation; opening/saving still
   // validates the exact selected source, revision and permissions.
   const items=rows(db,"SELECT id FROM frv_study WHERE operation_id=? AND state<>'archived' ORDER BY observed_at DESC,id",[row.operation_id]).flatMap(f=>{
    const x=v.read('frv.read',f.id);
    if(!x||!v.allows('sop.from_frv','frv.read',f.id))return [];
    const {id,rev,title,observed_at,state}=x.data;
    return [{id,rev,title,observed_at,state}];
   });
   return {revision_id:id,document_id:row.id,operation_id:row.operation_id,items};
  })},
  async openLibrary(actor,revision,input){
   if(unboundLibraryContext(input))return read(db=>{
    const a=checkedAccount(db,actor,revision),d=day(db),options=libraryOptions(db,a,input.kind,d);
    must(options.can_prepare,403,'Редактор недоступен');
    return {context:input,expected_revision:0,title:'',code:'',observed_at:'',operation:{name:'',unit:''},people:libraryPeople(db,a,d),text:null,options};
   });
   const ctx=read(db=>resolveCtx(db,actor,revision,input));
   let text;try{text=await sourceForEditor(ctx,readFile)}catch(e){if(e instanceof PilotError)throw e;throw new PilotError(422,'Не удалось подготовить проверенный исходник: '+String(e.message||'ошибка').split('\n')[0].slice(0,180))}
   return read(db=>{
    const next=resolveCtx(db,actor,revision,input);
    must(contextStamp(next)===contextStamp(ctx),409,'Документ изменился при открытии');
    const a=checkedAccount(db,actor,revision),d=day(db);
    // Only visible directory entries. Omit protected role names and unrelated personnel.
    const people=libraryPeople(db,a,d);
    return {context:ctx.input,expected_revision:ctx.expected,title:ctx.title,code:ctx.code,observed_at:ctx.observed_at,operation:ctx.operation,people,text};
   });
  },
  async saveLibrary(actor,revision,request){
   const combined=Object.hasOwn(request||{},'new_operation');
   must(keys(request,['request_id','context','expected_revision','title','code','observed_at','text',...(combined?['new_operation']:[])])&&typeof request.text==='string'&&Buffer.byteLength(request.text,'utf8')<=MAX_CONTENT,400,'Неверные поля сохранения');
   if(combined)must(unboundLibraryContext(request.context)&&request.expected_revision===0&&keys(request.new_operation,['unit_id','code','name'])&&Object.values(request.new_operation).every(x=>typeof x==='string'),400,'Неверная новая операция');
   const digest=requestDigest(request);
   const priorResult=db=>{
    const a=checkedAccount(db,actor,revision),prior=getReceipt(db,actor,request.request_id,digest);
    if(!prior)return null;
    const kind=request.context?.kind,access=libraryAccess(db,a,day(db));
    must(['sop','frv'].includes(kind)&&access.read(libraryReadAction(kind),kind==='sop'?prior.revision_id:prior.id),403,'Документ недоступен');
    return {...prior,duplicate:true};
   };
   const prior=read(priorResult);if(prior)return prior;
   // Combined operation + draft is one transaction. The operation command
   // uses the same scoped directory rights and domain validation as before.
   if(combined){
    const {new_operation, ...plain}=request;
    read(db=>{
     const a=checkedAccount(db,actor,revision),options=libraryOptions(db,a,plain.context.kind,day(db));
     must(options.operation_units.some(u=>u.id===new_operation.unit_id),403,'Нет права создавать операцию в этом подразделении');
    });
    const inspected=await inspectLibraryText(plain.context.kind,plain.text);
    let replay=false;
    return mutate(db=>{
     const existing=priorResult(db);if(existing){replay=true;return existing}
     const a=checkedAccount(db,actor,revision),d=day(db),options=libraryOptions(db,a,plain.context.kind,d);
     must(options.operation_units.some(u=>u.id===new_operation.unit_id),403,'Нет права создавать операцию в этом подразделении');
     const created=applyDirectoryCommand(db,{type:'operation',operation:'create',id:null,expected_revision:0,fields:{...new_operation,equipment_id:null,workplace_id:null,criticality:'normal'}},{day:d,at:at(),site:config(db).site,read:(action,id)=>readFor(db,a,action,id,d),allows:(action,anchor,id)=>directoryAllowed(db,a,action,anchor,id,d),audit:(action,target)=>audit(db,actor,action,target)});
     const linked={...plain,context:{...plain.context,operation_id:created.id}},ctx=resolveCtx(db,actor,revision,linked.context);
     const result=saveLibrary(db,linked,ctx,inspected,{at:at(),audit:(action,target)=>audit(db,actor,action,target)});
     addReceipt(db,actor,request.request_id,digest,result,at());return result;
    },candidate=>replay?undefined:persistSource(candidate,inspected.source,request.text));
   }
   const ctx=read(db=>resolveCtx(db,actor,revision,request.context));
   must(request.expected_revision===ctx.expected,409,'Документ изменился. Откройте актуальную редакцию.');
   // Revalidate the actual measured source when creating a draft from FRV.
   if(ctx.origin)try{await sourceForEditor(ctx,readFile)}catch(e){throw new PilotError(422,'Проект из ФРВ не подтверждён')}
   const inspected=await inspectLibraryText(ctx.input.kind,request.text);
   let replay=false;
   return mutate(db=>{
    const existing=priorResult(db);if(existing){replay=true;return existing}
    const current=resolveCtx(db,actor,revision,request.context);
    must(contextStamp(current)===contextStamp(ctx),409,'Документ изменился при сохранении');
    const result=saveLibrary(db,request,current,inspected,{at:at(),audit:(action,target)=>audit(db,actor,action,target)});
    if(current.input.kind==='sop'&&current.input.command==='revise')linkSopReviewDraft(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),current.input.revision_id,result.revision_id);
    addReceipt(db,actor,request.request_id,digest,result,at());return result;
   },candidate=>replay?undefined:persistSource(candidate,inspected.source,request.text));
  },
  passportLibrary(actor,revision,input){return mutate(db=>{
   const a=checkedAccount(db,actor,revision);
   const clock=siteClock(db);
   return passportLibrary(db,input,{...libraryAccess(db,a,clock.day),at:clock.at,offsetMinutes:clock.offset_minutes,audit:(action,target)=>audit(db,actor,action,target)});
  })},
  finalizeLibrary(actor,revision,input){return mutate(db=>{
   const a=checkedAccount(db,actor,revision);
   return finalizeLibrary(db,input,{...libraryAccess(db,a,day(db)),personId:a.person_id,at:at(),audit:(action,target)=>audit(db,actor,action,target)});
  })},
  notificationPreferences(actor,revision){return read(db=>{const a=approvalAccess(db,checkedAccount(db,actor,revision),day(db));return {...notificationPreferences(db,a),push_available:!!pushConfig&&pushDevices(db,a,pushConfig).enabled,email_available:!!emailConfig&&emailPreferences(db,a,emailConfig).available}})},
  saveNotificationPreferences(actor,revision,f){return mutate(db=>{const a=approvalAccess(db,checkedAccount(db,actor,revision),day(db));return {...saveNotificationPreferences(db,a,f),push_available:!!pushConfig&&pushDevices(db,a,pushConfig).enabled,email_available:!!emailConfig&&emailPreferences(db,a,emailConfig).available}})},
  notificationBackgroundStatus(actor,revision){return read(db=>{
   requireAdmin(db,actor,revision);const clock=siteClock(db);
   const accessFor=id=>{const a=account(db,id);return a&&approvalAccess(db,a,clock.day)};
   return {...backgroundStatus(db,clock,accessFor),sop_review:sopReviewStatus(db,clock.day,accessFor),last_scan:notificationScan,push:pushAdminStatus(db,pushConfig)};
  })},
  setNotificationPolicy(actor,revision,f){return mutate(db=>{
   requireAdmin(db,actor,revision);return saveReminderPolicy(db,actor,siteClock(db),f,(action,target)=>audit(db,actor,action,target));
  })},
  // The worker is an internal API, never exposed by the HTTP router. A
  // separate durable enqueue and drain allows restart between both commits.
  async runNotificationBackground({enqueueOnly=false}={}){
   const empty={enqueued:0,completed:0,cancelled:0,retried:0,failed:0,deferred:0};
   if(!backgroundEnabled()||process.env.LC81_SCHEDULER_DISABLED==='1')return empty;
   const ctx=db=>{const clock=siteClock(db);return {clock,accessFor:id=>{const a=account(db,id);return a&&approvalAccess(db,a,clock.day)}}};
   const result={...empty},started_at=new Date().toISOString();
   notificationScan={started_at,finished_at:null,state:'running'};
   try{
    const candidates=read(db=>{const c=ctx(db);return discoverBackground(db,c.clock,c.accessFor)});
    if(candidates.length)result.enqueued=await mutate(db=>{const c=ctx(db);return enqueueBackground(db,c.clock,c.accessFor,candidates)});
    if(!enqueueOnly){
     const ids=read(db=>readyBackground(db,siteClock(db)));
     if(ids.length)Object.assign(result,await mutate(db=>{const c=ctx(db);return drainBackground(db,c.clock,c.accessFor,ids)}));
    }
   }catch(e){
    if(e instanceof PilotError&&e.status===429)result.deferred++;
    else{notificationScan={started_at,finished_at:new Date().toISOString(),state:'error'};throw e}
   }
   notificationScan={started_at,finished_at:new Date().toISOString(),state:result.deferred?'deferred':'ok',...result};
   return result;
  },
  pushDevices(actor,revision){return read(db=>pushDevices(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),pushConfig))},
  registerPushDevice(actor,revision,f){return mutate(db=>registerPushDevice(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),pushConfig,f))},
  revokePushDevice(actor,revision,f){return mutate(db=>revokePushDevice(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),pushConfig,f))},
  queuePushTest(actor,revision,f){return mutate(db=>queuePushTest(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),pushConfig,f))},
  setPushPolicy(actor,revision,f){return mutate(db=>{requireAdmin(db,actor,revision);return setPushPolicy(db,actor,siteClock(db),pushConfig,f,(action,target)=>audit(db,actor,action,target))})},
  // Internal process-only runner, with an injectable transport for isolated
  // tests. Persist a claim before outbound I/O, never hold the writer while
  // waiting on a provider. No HTTP runner and no real network in CI.
  async runPushDelivery({enqueueOnly=false,claimOnly=false}={}){
   const result={enqueued:0,claimed:0,finished:0,deferred:0};
   if(!pushConfig||!backgroundEnabled()||process.env.LC81_SCHEDULER_DISABLED==='1')return result;
   if(pushRunning)return {...result,deferred:1};
   pushRunning=true;
   const ctx=db=>{const clock=siteClock(db);return {clock,accessFor:id=>{const a=account(db,id);return a&&approvalAccess(db,a,clock.day)}}};
   try{
    if(read(db=>pushNeedsRecovery(db)))await mutate(db=>recoverPush(db,siteClock(db)));
    if(read(db=>stalePushDevices(db,siteClock(db),pushConfig).length))await mutate(db=>retireStalePushDevices(db,siteClock(db),pushConfig));
    const candidates=read(db=>{const c=ctx(db);return discoverPush(db,c.clock,pushConfig,c.accessFor)});
    if(candidates.length)result.enqueued=await mutate(db=>{const c=ctx(db);return enqueuePush(db,c.clock,pushConfig,c.accessFor,candidates)});
    if(enqueueOnly)return result;
    const claims=[];
    for(let i=0;i<4;i++){
     if(!read(db=>pushReady(db,siteClock(db),pushConfig)))break;
     const claim=await mutate(db=>{const c=ctx(db);return claimPush(db,c.clock,pushConfig,c.accessFor)});
     if(!claim)break;
     claims.push(claim);result.claimed++;
     if(claimOnly)return result;
    }
    const outcomes=await Promise.allSettled(claims.map(async claim=>{
     const fresh=read(db=>{const c=ctx(db);return recheckPush(db,c.clock,pushConfig,c.accessFor,claim)});
     if(!fresh||fresh.changed){await mutate(db=>{const c=ctx(db);return releaseChangedPush(db,c.clock,pushConfig,c.accessFor,claim)});return 0}
     let response=null;
     try{response=await pushSender(pushConfig,fresh.device,fresh.notice_id,{ttl:fresh.ttl})}catch{}
     return mutate(db=>finishPush(db,siteClock(db),claim,response));
    }));
    for(const o of outcomes){if(o.status==='fulfilled')result.finished+=o.value;else if(o.reason instanceof PilotError&&o.reason.status===429)result.deferred++;else throw o.reason}
   }catch(e){if(e instanceof PilotError&&e.status===429)result.deferred++;else throw e}
   finally{pushRunning=false}
   return result;
  },
  emailAdminStatus(actor,revision){return read(db=>{requireAdmin(db,actor,revision);return emailAdminStatus(db,emailConfig,siteClock(db))})},
  setEmailPolicy(actor,revision,f){return mutate(db=>{requireAdmin(db,actor,revision);return setEmailPolicy(db,actor,siteClock(db),emailConfig,f,(action,target)=>audit(db,actor,action,target))})},
  saveEmailContact(actor,revision,f){return mutate(db=>{requireAdmin(db,actor,revision);return saveEmailContact(db,actor,siteClock(db),f,(action,target)=>audit(db,actor,action,target))})},
  queueEmailTest(actor,revision,f){return mutate(db=>{
   requireAdmin(db,actor,revision);const clock=siteClock(db),accessFor=id=>{const a=account(db,id);return a&&approvalAccess(db,a,clock.day)};
   return queueEmailTest(db,actor,clock,emailConfig,f,(action,target)=>audit(db,actor,action,target),accessFor);
  })},
  emailPreferences(actor,revision){return read(db=>emailPreferences(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),emailConfig))},
  saveEmailPreferences(actor,revision,f){return mutate(db=>saveEmailPreferences(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),emailConfig,f))},
  // Process-only. Persist each claim before SMTP; never hold the writer
  // during network I/O. A lost final acknowledgement is not auto-replayed.
  async runEmailDelivery({enqueueOnly=false,claimOnly=false}={}){
   const result={enqueued:0,claimed:0,finished:0,deferred:0};
   if(!emailConfig||!backgroundEnabled()||process.env.LC81_SCHEDULER_DISABLED==='1')return result;
   if(emailRunning)return {...result,deferred:1};
   emailRunning=true;
   const ctx=db=>{const clock=siteClock(db);return {clock,accessFor:id=>{const a=account(db,id);return a&&approvalAccess(db,a,clock.day)}}};
   try{
    if(read(emailNeedsRecovery))await mutate(db=>recoverEmail(db,siteClock(db)));
    const candidates=read(db=>{const c=ctx(db);return discoverEmail(db,c.clock,emailConfig,c.accessFor)});
    if(candidates.length)result.enqueued=await mutate(db=>{const c=ctx(db);return enqueueEmail(db,c.clock,emailConfig,c.accessFor,candidates)});
    if(enqueueOnly)return result;
    for(let i=0;i<2;i++){
     if(!read(db=>emailReady(db,siteClock(db))))break;
     const claim=await mutate(db=>{const c=ctx(db);return claimEmail(db,c.clock,emailConfig,c.accessFor)});
     if(!claim)break;
     result.claimed++;if(claimOnly)return result;
     const recheck=()=>read(db=>{const c=ctx(db);return recheckEmail(db,c.clock,emailConfig,c.accessFor,claim)});
     const fresh=recheck();
     const release=()=>mutate(db=>{const c=ctx(db);return releaseEmail(db,c.clock,emailConfig,c.accessFor,claim)});
     if(!fresh){result.finished+=await release();continue}
     const stillCurrent=()=>{const q=recheck();return !!q&&q.profile.binding===fresh.profile.binding&&JSON.stringify(q.message)===JSON.stringify(fresh.message)};
     let response=null;
     try{response=await emailSender(fresh.profile,fresh.message,{beforeEnvelope:stillCurrent,beforeData:stillCurrent})}catch{}
     result.finished+=response?.status==='cancelled'?await release():await mutate(db=>finishEmail(db,siteClock(db),emailConfig,claim,response));
    }
   }catch(e){if(e instanceof PilotError&&e.status===429)result.deferred++;else throw e}
   finally{emailRunning=false}
   return result;
  },
  notificationFeed(actor,revision,filter){return read(db=>notificationFeed(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),filter))},
  resolveNotification(actor,revision,id){return read(db=>resolveNotification(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),id))},
  readNotification(actor,revision,f){return mutate(db=>readNotification(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),f))},
  readAllNotifications(actor,revision,f){return mutate(db=>readAllNotifications(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),f))},
  approvalList(actor,revision,filter){return read(db=>approvalList(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),filter))},
  approvalDetail(actor,revision,id,roundId=null){return read(db=>approvalDetail(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),id,roundId))},
  familiarizationList(actor,revision,filter){return read(db=>familiarizationList(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),filter))},
  async confirmSopFamiliarization(actor,revision,f){
   const context=db=>prepareFamiliarizationAck(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),f);
   const c=read(context);await inspectApprovalSource(c.binding,readFile);
   return mutate(db=>confirmFamiliarization(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),f,c));
  },
  setSopFamiliarizationDeadline(actor,revision,f){return mutate(db=>setFamiliarizationDeadline(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),f))},
  familiarizationScopeOptions(actor,revision,id){return read(db=>familiarizationScopeOptions(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),id))},
  changeSopFamiliarizationScope(actor,revision,f){return mutate(db=>changeFamiliarizationScope(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),f))},
  async submitSopApproval(actor,revision,f){
   const ctx=read(db=>prepareApprovalSubmit(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),f));
   await inspectApprovalSource(ctx.b,readFile);
   if(ctx.route.previous)await inspectApprovalSource(ctx.route.previous,readFile);
   return mutate(db=>submitApproval(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),f,ctx));
  },
  async changeSopApproval(actor,revision,f){
   const ctx=read(db=>prepareApprovalChange(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),f));
   await inspectApprovalSource(ctx.b,readFile);
   if(ctx.transition==='effect'){const c=read(db=>approvalPreviewContext(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),f.revision_id,f.round_id));if(c.previous)await inspectApprovalSource(c.previous,readFile)}
   return mutate(db=>changeApproval(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),f,ctx));
  },
  async scheduleSopPublication(actor,revision,f){
   const ctx=read(db=>preparePublicationSchedule(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),f));
   await inspectApprovalSource(ctx.b,readFile);
   const preview=read(db=>approvalPreviewContext(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),f.revision_id,f.round_id));
   if(preview.previous)await inspectApprovalSource(preview.previous,readFile);
   return mutate(db=>schedulePublication(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),f,ctx));
  },
  cancelSopPublication(actor,revision,f){
   return mutate(db=>cancelPublication(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),f));
  },
  // Internal process-only runner. There is deliberately no HTTP tick API or
  // client-controlled time. The serialized store is the sole writer.
  async runDueSopPublications(){
   const jobs=read(db=>duePublications(db,day(db))),result={executed:0,blocked:0,deferred:0};
   const recoverable=e=>e instanceof PilotError&&[400,401,403,404,409,422].includes(e.status);
   const block=async(job,code)=>{try{
    if(await mutate(db=>blockDuePublication(db,job.id,siteClock(db),code,(actor,action,target)=>audit(db,actor,action,target))))result.blocked++;
   }catch(e){if(e instanceof PilotError&&e.status===429)result.deferred++;else throw e}};
   for(const job of jobs){
    const access=db=>approvalAccess(db,checkedAccount(db,job.account_id,job.credential_revision),day(db));
    let ctx;
    try{ctx=read(db=>prepareScheduledPublication(db,access(db),job.id))}
    catch(e){if(!recoverable(e))throw e;await block(job,'authorization_or_conditions');continue}
    if(!ctx)continue;
    try{await inspectApprovalSource(ctx.c.b,readFile);if(ctx.previous)await inspectApprovalSource(ctx.previous,readFile)}
    catch{await block(job,'source_invalid');continue}
    try{const done=await mutate(db=>executeScheduledPublication(db,access(db),job.id,ctx));if(done)result.executed++}
    catch(e){if(e instanceof PilotError&&e.status===429)result.deferred++;else if(recoverable(e))await block(job,'authorization_or_conditions');else throw e}
   }
   return result;
  },
  async saveSopApprovalImpact(actor,revision,f){
   const context=db=>approvalImpactContext(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),f);
   const ctx=read(context),next=await inspectApprovalSource(ctx.b,readFile);
   const old=ctx.old?await inspectApprovalSource(ctx.old,readFile):null;
   const same=old?compareApprovalSnapshots(ctx.old,old,ctx.b,next).same_work_content:false;
   return mutate(db=>saveApprovalImpact(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),f,ctx,same));
  },
  async readSopSheet(actor,revision,id,{mode,workplaceId=null,material='sop'}){
   must(isId(id)&&['library','training'].includes(mode),404,'Предпросмотр недоступен');
   const context=db=>{
    const account=checkedAccount(db,actor,revision),d=day(db),v=libraryAccess(db,account,d),access=trainingAccess(db,account,d);
    let revisionId=id,assigned=null;
    if(mode==='training'){
     if(workplaceId!==null)requireWorkplaceWork(db,workplaceAccess(db,account,d),access,workplaceId,'training',id);
     assigned=trainingSop(db,access,id);
     if(material==='twi'){const t=trainingDetail(db,access,id);must(t.cap.stage&&t.approved,404,'План TWI занятия недоступен');}
     if(material==='twi-learner')must(access.personId&&one(db,'SELECT trainee_id FROM training_assignment WHERE id=?',[id])?.trainee_id===access.personId,404,'Занятие недоступно');
     revisionId=one(db,'SELECT sop_revision_id FROM training_assignment WHERE id=?',[id])?.sop_revision_id;
    }else if(workplaceId!==null){
     const x=v.read('sop.read_effective',id);must(x?.data.document_id,404,'СОП рабочего места недоступен');
     requireWorkplaceDocument(db,workplaceAccess(db,account,d),workplaceId,x.data.document_id);
     must(currentSopRevision(db,v,x.data.document_id).revision_id===id,409,'Откройте актуальный СОП рабочего места');
    }
    const step=v.read('sop.read_steps',revisionId),current=v.read('sop.read_effective',revisionId),history=v.read('sop.read_history',revisionId);
    const pub=!!current&&v.allows('sop.read_public','sop.read_effective',revisionId);
    must(assigned||step||pub||history||current,404,'Предпросмотр СОП недоступен');
    const r=one(db,"SELECT r.id,r.version_no,r.state,r.payload_json,d.code FROM document_revision r JOIN document d ON d.id=r.document_id WHERE r.id=? AND d.kind='sop'",[revisionId]);
    must(r,404,'Редакция СОП недоступна');
    const payload=JSON.parse(r.payload_json);
    const label={code:r.code,title:(assigned?.title||current?.data.title||history?.data.title||step?.data.title||'СОП'),version_no:r.version_no};
    return {revisionId,label,state:r.state,source:validateRef(payload.source),projection:payload.projection,pub,steps:!!(assigned||step),photos:!!step&&photoAllowed(db,account,revisionId,d)};
   };
   const x=read(context),snapshot=await checkedLibrarySource(x,readFile);
   return read(db=>{
    const now=context(db);must(canonical(now)===canonical(x),409,'Редакция или права изменились');
    if(material==='twi')return {...x.label,revision_id:x.revisionId,...projectLibraryDetail('sop.read_twi',snapshot.raw)};
    if(material==='twi-learner'){
     const twi=projectLibraryDetail('sop.read_twi',snapshot.raw);
     const field=key=>twi.fields.find(f=>f.section==='prepare'&&f.key===key)?.value||'';
     return {...x.label,purpose:field('purpose'),preparation:field('prep'),outdated:twi.outdated};
    }
    const meta=x.pub?projectLibraryDetail('sop.read_public',snapshot.raw).meta:{operation:x.label.title};
    const c=snapshot.raw.constructor;
    return {label:x.label,notice:x.state==='effective'?'Действующая редакция на момент открытия · только просмотр':'Редакция для просмотра, не для выполнения работы',
     raw:{constructor:{meta,steps:x.steps?c.steps:[],safetyIconIds:x.pub?c.safetyIconIds:[],responsibles:[],agreedList:[]},photoAssets:x.photos?snapshot.raw.photoAssets:{}}};
   });
  },
  async approvalSheet(actor,revision,id,roundId,side){
   must(['current','previous'].includes(side)&&(isId(roundId)||side==='current'&&roundId===null),404,'Предпросмотр недоступен');
   const context=db=>{
    const a=approvalAccess(db,checkedAccount(db,actor,revision),day(db)),ctx=approvalPreviewContext(db,a,id,roundId);
    const b=side==='previous'?ctx.previous:ctx.binding;
    must(b&&(side!=='previous'||a.history(b.revision_id)||a.effective(b.revision_id)),404,'Редакция недоступна для просмотра');
    return {sha:ctx.sha,round_id:ctx.round_id,b};
   };
   const x=read(context),doc=await inspectApprovalSource(x.b,readFile);
   return read(db=>{const now=context(db);must(now.sha===x.sha&&now.round_id===x.round_id&&now.b.revision_id===x.b.revision_id,409,'Редакция изменилась');
    return {raw:doc.raw,label:{code:x.b.code,title:x.b.title,version_no:x.b.version_no}};
   });
  },
  async approvalMaterial(actor,revision,id,roundId=null,position=null,side='current'){
   must(['current','previous'].includes(side)&&!(position===null&&side==='previous'),400,'Некорректная сторона сравнения');
   const context=db=>approvalPreviewContext(db,approvalAccess(db,checkedAccount(db,actor,revision),day(db)),id,roundId);
   const ctx=read(context);let result;
   if(position===null){
    const p=await inspectApprovalSource(ctx.binding,readFile);
    const old=ctx.previous?await inspectApprovalSource(ctx.previous,readFile):null;
    result={...approvalPreview(ctx.binding,p),baseline_known:ctx.baseline_known,comparison:old?compareApprovalSnapshots(ctx.previous,old,ctx.binding,p):null};
   }else{
    const b=side==='previous'?ctx.previous:ctx.binding;must(b,404,'Предыдущая редакция недоступна');
    result=await approvalPhoto(b,await inspectApprovalSource(b,readFile),position);
   }
   return read(db=>{const next=context(db);must(next.sha===ctx.sha&&next.round_id===ctx.round_id,409,'Материал изменился');return result});
  },
  workplaceQrCatalog(actor,revision){return read(db=>{const a=checkedAccount(db,actor,revision);return workplaceQrCatalog(db,workplaceAccess(db,a,day(db)))})},
  workplaceQrView(actor,revision,id,includeWork=false){return read(db=>{const account=checkedAccount(db,actor,revision),d=day(db),wa=workplaceAccess(db,account,d),v=workplaceQrView(db,wa,id);return includeWork?{...v,work:workplaceWork(db,wa,trainingAccess(db,account,d),id,v)}:v})},
  sopCurrentStatus(actor,revision,documentId,workplaceId=null){return read(db=>{
   const a=checkedAccount(db,actor,revision),d=day(db),v=libraryAccess(db,a,d);
   if(workplaceId!==null)requireWorkplaceDocument(db,workplaceAccess(db,a,d),workplaceId,documentId);
   const r=currentSopRevision(db,v,documentId);
   // No document content, hidden revision history or additional permissions.
   return {document_id:r.document_id,revision_id:r.revision_id,version_no:r.version_no,can_steps:!!v.read('sop.read_steps',r.revision_id),checked_at:at()};
  })},
  sopQrTarget(actor,revision,documentId){return read(db=>{
   const a=checkedAccount(db,actor,revision),d=day(db),r=currentSopRevision(db,libraryAccess(db,a,d),documentId);
   return {document_id:r.document_id,revision_id:r.revision_id,code:r.code,version_no:r.version_no};
  })},
  libraryCard(actor,revision,id,{currentDocument=false,workplaceId=null}={}){
   return read(db=>{
    const a=checkedAccount(db,actor,revision),d=day(db),v=libraryAccess(db,a,d),access=trainingAccess(db,a,d);
    // Resolve the stable document and build its card against one committed snapshot.
    if(currentDocument){
     // A document selected from a workplace must still belong to it at
     // the instant the card is built. No stale list or client IDs authorize it.
     if(workplaceId!==null)requireWorkplaceDocument(db,workplaceAccess(db,a,d),workplaceId,id);
     id=currentSopRevision(db,v,id).revision_id;
    }
    const history=isId(id)&&v.read('sop.read_history',id),effective=isId(id)&&v.read('sop.read_effective',id),entry=history||effective;
    must(entry,404,'Карточка СОП недоступна');
    const doc=entry.data.document_id;
    const versions=rows(db,'SELECT id FROM document_revision WHERE document_id=? ORDER BY version_no DESC',[doc]).flatMap(({id})=>{
     const h=v.read('sop.read_history',id)||v.read('sop.read_effective',id);
     return h?[h.data]:[];
    });
    const measured=rows(db,'SELECT id FROM frv_study WHERE revision_id=? ORDER BY observed_at DESC,id',[id]).flatMap(({id})=>{
     const f=v.read('frv.read',id);
     return f?[projectView(db,a,'frv.read',f.data,d)]:[];
    });
    // Do not infer access to confidential history, evaluations or measurements
    // from the public SOP. Reuse the existing action-specific projections.
    let canEffect=false;
    if(history&&access.permissions.includes('analytics.read')){
     const o=subjectOptions(db,access);
     canEffect=o.reports.some(r=>r.id==='twi_effect')&&subjectOptions(db,access,'twi_effect').revisions.some(r=>r.id===id);
    }
    const pub=effective?projectView(db,a,'sop.read_effective',effective.data,d):null;
    const rev=history?projectView(db,a,'sop.read_history',history.data,d):(pub||entry.data);
    const origin=readableFrvOrigin(db,v,id),approval=approvalAccess(db,a,d);
    const familiarization=approval.personId?familiarizationList(db,approval,{kind:'visible',revision_id:id},false):null;
    return {day:d,revision:rev,versions,measured,review_owner:sopReviewOwnerInfo(db,access,v,approval,id),review_history:sopReviewHistory(db,access,v,approval,id),can_familiarization:!!familiarization?.registered,origin:origin?publicFrvOrigin(origin):null,evaluations:sopEvaluationsForRevision(db,access,id),can_evaluation:access.permissions.includes('sop.evaluation.read')&&!!history,can_effectiveness:canEffect,can_rollout:canReadRollout(db,access,id),can_preview_draft:!!history&&rev.state==='draft'&&approval.coordinate(id),can_public:!!effective&&v.allows('sop.read_public','sop.read_effective',id),can_steps:!!v.read('sop.read_steps',id),can_twi:!!pub?.can_twi,can_linked_frv:!!pub?.can_linked_frv};
   });
  },
  changeSopReviewCycle(actor,revision,f){return mutate(db=>{const a=checkedAccount(db,actor,revision),d=day(db);return changeSopReviewCycle(db,trainingAccess(db,a,d),libraryAccess(db,a,d),approvalAccess(db,a,d),f)})},
  assignSopReviewOwner(actor,revision,f){return mutate(db=>{const a=checkedAccount(db,actor,revision),d=day(db);return assignSopReviewOwner(db,trainingAccess(db,a,d),libraryAccess(db,a,d),f)})},
  rolloutDetail(actor,revision,id){return read(db=>rolloutDetail(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),id))},
  async saveRollout(actor,revision,f){
   const ctx=read(db=>prepareRollout(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f));
   const summary=await inspectRolloutSources(ctx,readFile);
   return mutate(db=>saveRollout(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f,ctx,summary));
  },
  async acceptRollout(actor,revision,f){
   const ctx=read(db=>prepareRolloutAcceptance(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f));
   const summary=await inspectRolloutSources(ctx,readFile);
   return mutate(db=>acceptRollout(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f,ctx,summary));
  },
  async libraryOrigin(actor,revision,id){
   const descriptor=db=>{
    const a=checkedAccount(db,actor,revision),d=day(db),x=readableFrvOrigin(db,libraryAccess(db,a,d),id);
    must(x,404,'Исходные замеры недоступны');return x;
   };
   const x=read(descriptor),text=await checkContent(x.source,await readFile(x.source));
   const inspected=await inspectSource(text,'frv');
   must(inspected.source.sha256===x.source.sha256&&inspected.source.size===x.source.size,503,'Исходник не подтверждён');
   const summary=projectLibraryDetail('frv.read_summary',JSON.parse(text));
   return read(db=>{
    const latest=descriptor(db);
    must(latest.study_id===x.study_id&&latest.source.sha256===x.source.sha256,409,'Связь с исходным ФРВ изменилась');
    return {...publicFrvOrigin(latest),summary};
   });
  },
  async libraryDetail(actor,revision,action,id){
   const desc=read(db=>detailDescriptor(db,action,id,libraryAccess(db,checkedAccount(db,actor,revision),day(db))));
   const data=await checkedLibrarySource(desc,readFile);
   return read(db=>{
    const latest=detailDescriptor(db,action,id,libraryAccess(db,checkedAccount(db,actor,revision),day(db)));
    must(latest.source.sha256===desc.source.sha256,409,'Материал изменился');
    const material=projectLibraryDetail(action,data.raw);
    if(action==='sop.read_twi'){const r=one(db,'SELECT r.version_no,d.code FROM document_revision r JOIN document d ON d.id=r.document_id WHERE r.id=?',[id]);must(r,404,'Редакция СОП недоступна');return {...material,revision_id:id,version_no:r.version_no,code:r.code}}
    return material;
   });
  },
  async sopPhoto(actor,revision,id,position){
   must(isId(id)&&Number.isSafeInteger(position)&&position>=1&&position<=1000,404,'Фото недоступно');
   const descriptor=read(db=>{
    const a=account(db,actor);must(a&&a.credential_revision===revision&&photoAllowed(db,a,id,day(db)),404,'Фото недоступно');
    return photoDescriptor(db,id,position);
   });
   must(descriptor,404,'Фото недоступно');
   const file=path.join(dataDir,'documents',descriptor.source.sha256+'.json');
   const st=await fs.stat(file);must(st.isFile()&&st.size===descriptor.source.size&&st.size<=MAX_CONTENT,503,'Исходник не подтверждён');
   const text=new TextDecoder('utf-8',{fatal:true}).decode(await fs.readFile(file));
   const result=await extractPhoto(descriptor,text);
   // Authorization and effective revision may have changed during I/O.
   read(db=>{
    const a=account(db,actor),latest=photoDescriptor(db,id,position);
    must(a&&a.credential_revision===revision&&photoAllowed(db,a,id,day(db))&&latest?.source.sha256===descriptor.source.sha256&&latest.sourceId===descriptor.sourceId,404,'Фото недоступно');
   });
   return result;
  },
  upgradeManagerPolicy(actor,input,revision){
   return mutate(db=>{
    requireAdmin(db,actor,revision);must(keys(input,['revision']),400,'Неверные поля политики');
    const id=config(db).manager,old=one(db,'SELECT * FROM lc81_policy WHERE role_id=?',[id]);
    must(old&&old.revision===input.revision,409,'Политика изменилась');
    const permissions=managerPolicy(db);
    if(JSON.stringify([...JSON.parse(old.permissions_json)].sort())===JSON.stringify([...permissions].sort()))return {revision:old.revision};
    db.run('UPDATE lc81_policy SET revision=revision+1,permissions_json=? WHERE role_id=?',[JSON.stringify(permissions),id]);
    audit(db,actor,'policy.manager_upgrade',id);
    return {revision:old.revision+1};
   });
  },
  directoryInfo(actor,type){
   return read(db=>{
    const a=account(db,actor);
    must(a&&Object.hasOwn(DIRECTORIES,type),404,'Справочник недоступен');
    const d=DIRECTORIES[type],date=day(db);
    must(permissionsFor(db,a).includes(d.read),404,'Справочник недоступен');
    const refs={};
    for(const [t,action] of [['org_unit','org.read'],['equipment','equipment.read'],['workplace','workplace.read'],['profession','profession.read'],['position','position.read'],['work_shift','shift.read']]){
     refs[t]=rows(db,'SELECT id FROM '+t+' WHERE archived=0 ORDER BY id').flatMap(({id})=>{
      const r=readFor(db,a,action,id,date);
      return r?[{id,label:r.data.name,unit_id:r.data.unit_id??null,can_create:t==='org_unit'&&(!SITE_REFERENCE_TYPES.includes(type)||id===config(db).site)&&directoryAllowed(db,a,d.create,'org.read',id,date)}]:[];
     });
    }
    return {type,definition:directorySchema(type),refs,can_create:refs.org_unit.some(x=>x.can_create),day:date,...(['person','workplace'].includes(type)?{personnel_links:personnelLinkCapabilities(db,lc9AdminContext(db,a))}:{}),...(type==='person'?{can_transfer_requests:receivingUnits(db,trainingAccess(db,a,date)).length>0}:{}),...(type==='person'&&refs.org_unit.some(x=>x.can_create)?{initial_personnel:initialPersonnelOptions(db,initialPersonnelAccess(db,a,date))}:{})};
   });
  },
  journalWorkspace(actor,revision,f){return read(db=>journalWorkspace(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f))},
  async revisionChange(actor,revision,oldId,newId){
   const ctx=read(db=>revisionReviewContext(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),oldId,newId));
   const same=await inspectRevisionChange(ctx,readFile);
   return read(db=>{
    const current=revisionReviewContext(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),oldId,newId);
    must(current.old_source.sha256===ctx.old_source.sha256&&current.new_source.sha256===ctx.new_source.sha256,409,'Редакции изменились');
    return publicRevisionReview(current,same);
   });
  },
  async saveRevisionChange(actor,revision,f){
   const ctx=read(db=>revisionReviewContext(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f?.old_id,f?.new_id));
   must(ctx.can_review,403,'Нет полномочий принимать решение по изменению СОП');
   const same=await inspectRevisionChange(ctx,readFile);
   return mutate(db=>saveRevisionReview(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f,ctx,same));
  },
  retrainingWorkspace(actor,revision,f){return read(db=>retrainingWorkspace(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f))},
  sopEvaluationWorkspace(actor,revision,f){return read(db=>sopEvaluationWorkspace(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f))},
  sopEvaluationOptions(actor,revision){return read(db=>sopEvaluationOptions(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db))))},
  sopEvaluationDetail(actor,revision,kind,id){return read(db=>sopEvaluationDetail(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),kind,id))},
  createSopEvaluation(actor,revision,f){return mutate(db=>createSopEvaluation(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f))},
  installSopMethod(actor,revision,f){return mutate(db=>installSopMethod(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f))},
  importTypes(actor,revision){return read(db=>{const a=checkedAccount(db,actor,revision),c=lc9AdminContext(db,a),caps=administrativeCapabilities(db,c);return {types:importTypes(trainingAccess(db,a,c.day)),max_bytes:2*1024*1024,whole_book:caps.reference,reference_only:!c.bootstrap}})},
  async wholeWorkbookTemplate(actor,revision){
   const v=read(db=>{const c=lc9AdminContext(db,checkedAccount(db,actor,revision));must(administrativeCapabilities(db,c).reference,403,'Первичное заполнение недоступно');return {code:one(db,'SELECT code FROM org_unit WHERE id=?',[c.site]).code,referenceOnly:!c.bootstrap}});
   const file=await makeWholeWorkbook(v.code,v.referenceOnly);
   read(db=>{const c=lc9AdminContext(db,checkedAccount(db,actor,revision));must(administrativeCapabilities(db,c).reference,403,'Первичное заполнение недоступно')});
   return {file,name:'LeanCenter-LC9-directories.xlsx',reference_only:v.referenceOnly};
  },
  async previewWholeWorkbook(actor,revision,f){
   read(db=>{const c=lc9AdminContext(db,checkedAccount(db,actor,revision));must(administrativeCapabilities(db,c).reference,403,'Первичное заполнение недоступно')});
   const parsed=await parseWholeWorkbook(f);
   return read(db=>{
    const a=checkedAccount(db,actor,revision),c=lc9AdminContext(db,a);
    must(administrativeCapabilities(db,c).reference,403,'Первичное заполнение недоступно');checkWholeScope(parsed,!c.bootstrap);
    const access=trainingAccess(db,a,c.day),copy=openDb(SQL,bytesOf(db),{upgrade:false});
    try{
     const previewContext={...c,audit:()=>{}};
     const result=planWholeWorkbook(copy,previewContext,parsed,{day:c.day,at:c.at,site:c.site,read:(action,id)=>readFor(copy,a,action,id,c.day),allows:(action,anchor,id)=>directoryAllowed(copy,a,action,anchor,id,c.day),audit:()=>{}});
     return {...result,token:result.can_commit?makeImportToken(db,access,parsed):null};
    }finally{copy.close()}
   });
  },
  async commitWholeWorkbook(actor,revision,f){
   read(db=>{const c=lc9AdminContext(db,checkedAccount(db,actor,revision));must(administrativeCapabilities(db,c).reference,403,'Первичное заполнение недоступно')});
   const parsed=await parseWholeWorkbook(f,true);
   return mutate(db=>{
    const a=checkedAccount(db,actor,revision),c=lc9AdminContext(db,a),access=trainingAccess(db,a,c.day);
    must(administrativeCapabilities(db,c).reference,403,'Первичное заполнение недоступно');checkWholeScope(parsed,!c.bootstrap);checkImportToken(db,access,parsed,f.token);
    const result=planWholeWorkbook(db,c,parsed,{day:c.day,at:c.at,site:c.site,read:(action,id)=>readFor(db,a,action,id,c.day),allows:(action,anchor,id)=>directoryAllowed(db,a,action,anchor,id,c.day),audit:c.audit});
    must(result.can_commit,409,'Импорт всей книги не подтверждён: повторите предварительную проверку');
    const event=uuid();db.run('INSERT INTO lc81_meta(key,value) VALUES(?,?)',['reason:'+event,parsed.reason]);c.audit('lc9.import.workbook',event);
    return {counts:result.counts};
   });
  },
  async inspectDirectoryFile(actor,revision,f){
   read(db=>importAllowed(trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f?.type));
   const data=await inspectDirectoryFile(f);
   read(db=>importAllowed(trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f?.type));return data;
  },
  async previewDirectoryFile(actor,revision,f){
   read(db=>importAllowed(trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f?.type));
   const parsed=await parseDirectoryFile(f);
   return read(db=>{
    const a=checkedAccount(db,actor,revision),d=day(db),access=trainingAccess(db,a,d),copy=openDb(SQL,bytesOf(db),{upgrade:false});
    try{
     const result=planDirectoryImport(copy,access,parsed,{day:d,at:at(),site:config(copy).site,read:(action,id)=>readFor(copy,a,action,id,d),allows:(action,anchor,id)=>directoryAllowed(copy,a,action,anchor,id,d),audit:()=>{}});
     return {...result,token:result.can_commit?makeImportToken(db,access,parsed):null};
    }finally{copy.close()}
   });
  },
  async commitDirectoryFile(actor,revision,f){
   read(db=>importAllowed(trainingAccess(db,checkedAccount(db,actor,revision),day(db)),f?.type));
   const parsed=await parseDirectoryFile(f,true);
   return mutate(db=>{
    const a=checkedAccount(db,actor,revision),d=day(db),access=trainingAccess(db,a,d);
    importAllowed(access,parsed.type);checkImportToken(db,access,parsed,f.token);
    const result=planDirectoryImport(db,access,parsed,{day:d,at:at(),site:config(db).site,read:(action,id)=>readFor(db,a,action,id,d),allows:(action,anchor,id)=>directoryAllowed(db,a,action,anchor,id,d),audit:(action,target)=>audit(db,actor,action,target)});
    must(result.can_commit,409,'Импорт не подтверждён: появились конфликты. Выполните предварительную проверку');
    return {counts:result.counts};
   });
  },
  formsCatalog(actor,revision){return read(db=>formsCatalog(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db))))},
  exportForm(actor,revision,input){
   let result;
   return mutate(db=>{const user=checkedAccount(db,actor,revision);const a=trainingAccess(db,user,day(db));result=input?.kind==='annual_l1'?annualWorkbook(db,a,input):prepareForm(db,a,input,lc9AdminContext(db,user));return result},async()=>{await serializeForm(result)});
  },
  employmentDetail(actor,revision,id){return read(db=>employmentDetail(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),id))},
  transferEmployment(actor,revision,input){return mutate(db=>transferEmployment(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),input,config(db).site))},
  lc9TransferRequests(actor,revision){return read(db=>transferRequests(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db))))},
  lc9RequestTransfer(actor,revision,input){return mutate(db=>requestEmploymentTransfer(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),input))},
  lc9ChangeTransferRequest(actor,revision,input){return mutate(db=>changeEmploymentRequest(db,trainingAccess(db,checkedAccount(db,actor,revision),day(db)),input,{site:config(db).site,contextFor:id=>{const a=account(db,id);return a?trainingAccess(db,a,day(db)):null}}))},
  changeDirectory(actor,revision,input){
   return mutate(db=>{
    const a=account(db,actor);must(a&&a.credential_revision===revision,401,'Сеанс завершён');
    const d=day(db);
    must(Object.hasOwn(DIRECTORIES,input?.type)&&permissionsFor(db,a).includes(DIRECTORIES[input.type].read),403,'Справочник недоступен');
    if(Object.hasOwn(input,'initial'))return createInitialEmployee(db,initialPersonnelAccess(db,a,d),input);
    return applyDirectoryCommand(db,input,{day:d,at:at(),site:config(db).site,read:(action,id)=>readFor(db,a,action,id,d),allows:(action,anchorAction,id)=>directoryAllowed(db,a,action,anchorAction,id,d),audit:(action,target)=>audit(db,actor,action,target)});
   });
  },
  implementOwnTask(actor,revision,input){
   return mutate(db=>{
    const a=account(db,actor);
    must(a&&a.credential_revision===revision,401,'Сеанс завершён');
    must(keys(input,['id','expected_revision','result'])&&isId(input.id)&&Number.isSafeInteger(input.expected_revision)&&input.expected_revision>0&&typeof input.result==='string'&&input.result.trim().length>0&&input.result.length<=2000,400,'Неверные поля выполнения');
    const sec=security(db,actor),clock=siteClock(db),d=clock.day,access=trainingAccess(db,a,d),scoped=access.leadershipResultAccess(input.id);
    must(a.bootstrap!==1&&(scoped?scoped.role==='owner'&&!!access.read('task.read',input.id):canImplementOwnTask(db,sec,actor,input.id,d)&&readAuthorized(db,sec,actor,'task.read',input.id,d)),403,'Можно выполнить только своё назначенное мероприятие');
    const row=one(db,'SELECT * FROM action_item WHERE id=?',[input.id]);
    must(row?.rev===input.expected_revision,409,'Запись изменилась; обновите данные');
    must(row.kind!=='trainee_training'||row.followup_assignment_id,422,'Сначала свяжите мероприятие с повторным обучением');
    must(row.kind!=='instructor_training'||row.followup_assignment_id,422,'Сначала свяжите мероприятие с новым назначением TWI инструктора');
    const reviewFields=taskReviewSubmitFields(db,access,row,taskResource(db,row,d));
    const eventId=uuid();
    try{applyEvent(db,{id:eventId,entity_type:'action_item',entity_id:input.id,operation:'update',expected_revision:row.rev,payload:{command:'implement',result:input.result.trim(),business_offset_minutes:clock.offset_minutes,...reviewFields},occurred_at:clock.at})}catch{throw new PilotError(422,'Выполнение не прошло существующие проверки мероприятия')}
    audit(db,actor,'task.implement_own',eventId);
    return one(db,'SELECT id,state,rev FROM action_item WHERE id=?',[input.id]);
   });
  },
  // Offline administrative maintenance only. No HTTP route exports this file.
  async copyCheckpoint(target,{externalizePhotos=false}={}){
   ready();must(!firstSetupPending(current),409,'Завершите первичную настройку перед созданием переносимой копии');must(path.isAbsolute(target),400,'Абсолютный путь новой папки');
   must(queued===0&&!copying,409,'Остановите сервер перед копированием');
   copying=true;let created=false,converted=null,migration=null;
   try{
    checkRemarkPhotoFiles(current,dataDir);
    await fs.mkdir(target,{mode:0o700});created=true; // EEXIST is deliberate
    await copySources(current,target,async sha=>new TextDecoder('utf-8',{fatal:true}).decode(await fs.readFile(path.join(dataDir,'documents',sha+'.json'))));
    if(externalizePhotos&&!externalRemarkPhotos(current)){
     converted=openDb(SQL,bytesOf(current),{upgrade:false});
     migration=await migrateInlineRemarkPhotos(converted,target);checkPrivate(converted);
    }else await copyRemarkPhotoFiles(current,dataDir,target);
    const snapshot=converted??current,checkpoint=pack(snapshot),id=meta(snapshot,'database_id');
    await atomicReplace(path.join(target,'secure.lc81'),checkpoint);
    await atomicReplace(path.join(target,'initialized'),Buffer.from(id+'\n'));
    const checked=await unpack(SQL,path.join(target,'secure.lc81'));
    try{await checkSources(checked,target);checkRemarkPhotoFiles(checked,target);must(meta(checked,'database_id')===id,503,'Копия другой базы')}finally{checked.close()}
    must((await fs.readFile(path.join(target,'secure.lc81'))).equals(checkpoint),503,'Копия не подтверждена');
    return {database_id:id,sha256:digest(checkpoint),...(externalizePhotos?{photo_storage:PHOTO_STORAGE_FILES,converted:!!converted,...(migration??{})}:{})};
   }catch(e){if(created)await fs.rm(target,{recursive:true,force:true});throw e}finally{converted?.close();copying=false}
  },
  async close(){if(closed)return;closed=true;await tail;current.close();await release()}
 };
}

// Offline recovery from an explicitly stopped, isolated COPY of a crashed
// storage. This never removes a writer lock, opens a live writer, or changes
// the original directory. Only a new independently verified checkpoint is made.
export async function recoverLockedSnapshot(source,target,{confirmedOffline=false}={}){
 must(confirmedOffline===true&&path.isAbsolute(source)&&path.isAbsolute(target),400,'Подтвердите остановленную изолированную копию и абсолютные пути');
 const from=await fs.realpath(source),parent=await fs.realpath(path.dirname(target)),to=path.resolve(parent,path.basename(target));
 must(from!==to&&!to.startsWith(from+path.sep)&&!from.startsWith(to+path.sep),400,'Требуются отдельные каталоги');
 const file=path.join(from,'secure.lc81'),marker=path.join(from,'initialized'),lock=path.join(from,'writer.lock');
 const [st,mark,locked,docs]=await Promise.all([fs.lstat(file),fs.lstat(marker),fs.lstat(lock),fs.lstat(path.join(from,'documents'))]);
 must(st.isFile()&&st.size<=MAX+MAGIC.length+65&&st.size>MAGIC.length+165&&mark.isFile()&&locked.isFile()&&docs.isDirectory(),503,'Некорректная структура аварийной копии');
 const original=await fs.readFile(file),identity=await fs.readFile(marker,'utf8'),{SQL}=await pilotSql(),db=unpackBytes(SQL,original);
 let created=false;
 try{
  must(!firstSetupPending(db),409,'Нельзя повторно открыть мастер из аварийной копии');
  const id=meta(db,'database_id');must(identity===id+'\n',503,'Маркер не совпадает с базой');
  await checkSources(db,from);checkRemarkPhotoFiles(db,from);
  await fs.mkdir(to,{mode:0o700});created=true;
  await copySources(db,to,async sha=>new TextDecoder('utf-8',{fatal:true}).decode(await fs.readFile(path.join(from,'documents',sha+'.json'))));
  await copyRemarkPhotoFiles(db,from,to);
  await atomicReplace(path.join(to,'secure.lc81'),original);
  await atomicReplace(path.join(to,'initialized'),Buffer.from(identity));
  const checked=await unpack(SQL,path.join(to,'secure.lc81'));
  try{must(meta(checked,'database_id')===id,503,'Восстановлена другая база');await checkSources(checked,to);checkRemarkPhotoFiles(checked,to)}finally{checked.close()}
  const lockAfter=await fs.lstat(lock);
  must(lockAfter.isFile()&&lockAfter.ino===locked.ino&&lockAfter.dev===locked.dev&&lockAfter.mtimeMs===locked.mtimeMs&&
   (await fs.readFile(file)).equals(original)&&(await fs.readFile(marker,'utf8'))===identity&&(await fs.readFile(path.join(to,'secure.lc81'))).equals(original),503,'Источник изменился во время проверки');
  await checkSources(db,from);checkRemarkPhotoFiles(db,from);
  return {database_id:id,sha256:digest(original),source_lock_preserved:true};
 }catch(e){if(created)await fs.rm(to,{recursive:true,force:true});throw e}finally{db.close()}
}
