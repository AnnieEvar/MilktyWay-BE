import { z } from "zod";
import type { Request } from "express";
import type { AuthContext } from "../../../../shared/application/auth-context.js";
import { dataResponse, jsonSchema, operation } from "../../../../shared/http/openapi.js";
import type { OperationsService } from "../application/operations.service.js";
import {
  settingsGroups,
  settingsSchemas,
  salesSettings,
  manualDiscountPolicy,
} from "../domain/operations.js";
import * as s from "./operations.schemas.js";

interface Endpoint {
  method: "get" | "post" | "patch" | "put" | "delete";
  path: string;
  operationId: string;
  summary: string;
  body?: z.ZodType;
  query?: z.ZodType;
  response: z.ZodType;
  paginated?: boolean;
  status?: number;
  description?: string;
  run(service: OperationsService, auth: AuthContext, req: Request): Promise<unknown>;
}
const data = async (value: Promise<unknown>) => ({ data: await value });
const reqId = (req: Request) => s.id.parse(req.params.id);
const reauthenticate = z.object({ reauthenticate: z.boolean() });
export const operationsEndpoints: Endpoint[] = [
  {
    method: "get",
    path: "/users/me/profile",
    operationId: "getMyStaffProfile",
    summary: "Read the current staff profile",
    response: s.profileView,
    run: (svc, auth) => data(svc.profile(auth)),
  },
  {
    method: "patch",
    path: "/users/me/profile",
    operationId: "updateMyStaffProfile",
    summary: "Update own name, phone and address with optimistic locking",
    body: s.profilePatch,
    response: s.profileView,
    run: (svc, auth, req) => data(svc.updateProfile(auth, s.profilePatch.parse(req.body))),
  },
  {
    method: "get",
    path: "/users/:id/profile",
    operationId: "getManagedStaffProfile",
    summary: "Read a subordinate profile within management scope",
    response: s.profileView,
    run: (svc, auth, req) => data(svc.profile(auth, reqId(req))),
  },
  {
    method: "patch",
    path: "/users/:id/profile",
    operationId: "updateManagedStaffProfile",
    summary: "Update a subordinate profile with an audit reason",
    body: s.managedProfilePatch,
    response: s.profileView,
    run: (svc, auth, req) => {
      const { reason, ...patch } = s.managedProfilePatch.parse(req.body);
      return data(svc.updateProfile(auth, patch, reqId(req), reason));
    },
  },
  {
    method: "post",
    path: "/users/me/password",
    operationId: "changeMyStaffPassword",
    summary: "Verify current password, change password and revoke every session",
    description:
      "At least 12 characters; requires current password. Success invalidates access and refresh tokens for all sessions, including the caller. Log in again. Rate limited per staff account.",
    body: s.passwordChange,
    response: reauthenticate,
    run: (svc, auth, req) => data(svc.changePassword(auth, s.passwordChange.parse(req.body))),
  },
  {
    method: "get",
    path: "/users/me/sessions",
    operationId: "listMyStaffSessions",
    summary: "List own live sessions, without tokens or fabricated device data",
    response: z.array(s.sessionView),
    run: (svc, auth) => data(svc.sessions(auth)),
  },
  {
    method: "delete",
    path: "/users/me/sessions/:id",
    operationId: "revokeMyStaffSession",
    summary: "Revoke one of own sessions",
    response: reauthenticate,
    run: (svc, auth, req) => data(svc.revokeSession(auth, reqId(req))),
  },
  {
    method: "get",
    path: "/staff/work-shifts",
    operationId: "listStaffWorkShifts",
    summary: "List the roster: managers see their branches, staff see themselves",
    query: s.rosterQuery,
    response: s.shiftView,
    paginated: true,
    run: (svc, auth, req) => svc.roster(auth, s.rosterQuery.parse(req.query)),
  },
  {
    method: "post",
    path: "/staff/work-shifts",
    operationId: "scheduleStaffWorkShift",
    summary: "Schedule a future work shift, preventing overlapping assignments",
    body: s.shiftCreate,
    response: s.shiftView,
    status: 201,
    run: (svc, auth, req) => data(svc.createShift(auth, s.shiftCreate.parse(req.body))),
  },
  {
    method: "post",
    path: "/staff/work-shifts/:id/cancel",
    operationId: "cancelStaffWorkShift",
    summary: "Cancel a future roster shift after resolving open change requests",
    body: s.shiftGuard,
    response: s.shiftView,
    run: (svc, auth, req) => {
      const input = s.shiftGuard.parse(req.body);
      return data(svc.cancelShift(auth, reqId(req), input.lockVersion, input.reason));
    },
  },
  {
    method: "get",
    path: "/staff/shift-replacements",
    operationId: "listAvailableShiftReplacements",
    summary: "List available colleagues of the same role for a roster shift",
    query: s.replacementQuery,
    response: z.array(s.replacementView),
    run: (svc, auth, req) =>
      data(svc.replacements(auth, s.replacementQuery.parse(req.query).shiftId)),
  },
  {
    method: "get",
    path: "/staff/shift-changes",
    operationId: "listStaffShiftChanges",
    summary: "List shift changes within branch or participant scope",
    query: s.changesQuery,
    response: s.changeView,
    paginated: true,
    run: (svc, auth, req) => svc.changes(auth, s.changesQuery.parse(req.query)),
  },
  {
    method: "post",
    path: "/staff/shift-changes",
    operationId: "requestStaffShiftChange",
    summary: "Request a colleague to take a scheduled work shift",
    body: s.changeCreate,
    response: s.changeView,
    status: 201,
    run: (svc, auth, req) => data(svc.requestChange(auth, s.changeCreate.parse(req.body))),
  },
  {
    method: "post",
    path: "/staff/shift-changes/:id/decision",
    operationId: "decideStaffShiftChange",
    summary: "Accept, decline, approve, reject or cancel a shift change",
    description:
      "Replacement accepts first, then an independent branch manager or admin approves. Approval rechecks role, assignment, shift version and overlap and transfers the roster atomically. Cash shifts and cash reconciliation are separate.",
    body: s.changeDecision,
    response: s.changeView,
    run: (svc, auth, req) =>
      data(svc.decideChange(auth, reqId(req), s.changeDecision.parse(req.body))),
  },
  {
    method: "get",
    path: "/notifications",
    operationId: "listMyStaffNotifications",
    summary: "Read own persistent inbox, filtered by current role and scope",
    query: s.noticeQuery,
    response: s.noticeView,
    paginated: true,
    run: (svc, auth, req) => svc.notifications(auth, s.noticeQuery.parse(req.query)),
  },
  {
    method: "patch",
    path: "/notifications/:id",
    operationId: "markMyStaffNotification",
    summary: "Mark an own visible notification read or unread",
    body: s.noticeRead,
    response: z.object({ id: s.id, read: z.boolean() }),
    run: (svc, auth, req) =>
      data(svc.markNotification(auth, reqId(req), s.noticeRead.parse(req.body).read)),
  },
  {
    method: "post",
    path: "/notifications/inbox",
    operationId: "updateMyStaffInbox",
    summary: "Mark visible messages read or archive read messages up to a cutoff",
    body: s.inboxUpdate,
    response: z.object({ updated: z.number().int() }),
    run: (svc, auth, req) => {
      const input = s.inboxUpdate.parse(req.body);
      return data(svc.updateInbox(auth, input.action, input.before));
    },
  },
  ...settingsGroups.flatMap((group): Endpoint[] => {
    const body = z
      .object({
        lockVersion: s.version.nullable(),
        value:
          group === "sales"
            ? salesSettings.extend({ manualDiscount: manualDiscountPolicy.optional() })
            : settingsSchemas[group],
        reason: s.reason,
      })
      .strict();
    const response = z.object({
      group: z.literal(group),
      value: settingsSchemas[group],
      lockVersion: s.version.nullable(),
      updatedAt: z.iso.datetime().nullable(),
    });
    return [
      {
        method: "get",
        path: `/settings/${group}`,
        operationId: `getOperationSettings_${group}`,
        summary: `Read ${group} settings and their version`,
        response,
        run: (svc, auth) => data(svc.settings(auth, group)),
      },
      {
        method: "put",
        path: `/settings/${group}`,
        operationId: `saveOperationSettings_${group}`,
        summary: `Save ${group} settings (admin only)`,
        body,
        response,
        run: (svc, auth, req) => {
          const input = body.parse(req.body);
          return data(svc.saveSettings(auth, group, input.lockVersion, input.value, input.reason));
        },
      },
    ];
  }),
];
export const operationsOpenApi = {
  paths: Object.fromEntries(
    [...new Set(operationsEndpoints.map((endpoint) => endpoint.path))].map((path) => [
      `/api/v1${path.replaceAll(":id", "{id}")}`,
      Object.fromEntries(
        operationsEndpoints
          .filter((endpoint) => endpoint.path === path)
          .map((endpoint) => [
            endpoint.method,
            operation("AU - Staff operations", endpoint.operationId, endpoint.summary, {
              ...(endpoint.body ? { body: endpoint.body } : {}),
              ...(endpoint.query ? { query: endpoint.query } : {}),
              ...(endpoint.description ? { description: endpoint.description } : {}),
              id: path.includes(":id"),
              browser: endpoint.method !== "get",
              status: endpoint.status ?? 200,
              response:
                endpoint.operationId === "listMyStaffNotifications"
                  ? {
                      ...dataResponse(jsonSchema(endpoint.response), true),
                      required: ["data", "meta", "unreadCount"],
                      properties: {
                        ...(dataResponse(jsonSchema(endpoint.response), true).properties as Record<
                          string,
                          unknown
                        >),
                        unreadCount: { type: "integer", minimum: 0 },
                      },
                    }
                  : dataResponse(jsonSchema(endpoint.response), endpoint.paginated),
            }),
          ]),
      ),
    ]),
  ),
};
