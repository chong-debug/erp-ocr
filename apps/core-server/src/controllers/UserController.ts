import { userContr } from '@erp-ocr/contract/core';
import { Controller } from '@jig-software/koa-di';
import { Inject } from '@jig-software/mini-di';

import { requirePermission, requirePrincipal } from '../auth/accessControl';
import { UserService } from '../providers/UserService';

export class UserController extends Controller {
  @Inject() declare private userServ: UserService;

  constructor() {
    super();
    this.implement(userContr, (r) =>
      r.handlers({
        listUsers: {
          middlewares: [requirePermission('users:read')],
          handler: (query) => this.userServ.listUsers(query),
        },
        createLocalUser: {
          middlewares: [requirePermission('users:create')],
          handler: async (input, ctx) => {
            const result = await this.userServ.create(input, requirePrincipal(ctx), ctx.state.correlationId);
            ctx.set('x-operation-id', result.operationId);
            return result.user;
          },
        },
        getUser: {
          middlewares: [requirePermission('users:read')],
          handler: (_id) => this.userServ.get(_id),
        },
        updateUserProfile: {
          middlewares: [requirePermission('users:update-profile')],
          handler: async (_id, patch, ctx) => {
            const result = await this.userServ.updateProfile(
              _id,
              patch,
              requirePrincipal(ctx),
              ctx.state.correlationId,
            );
            ctx.set('x-operation-id', result.operationId);
            return result.user;
          },
        },
        replaceUserRoleAssignments: {
          middlewares: [requirePermission('users:update-role-assignment')],
          handler: async (_id, patch, ctx) => {
            const result = await this.userServ.replaceRoleAssignments(
              _id,
              patch,
              requirePrincipal(ctx),
              ctx.state.correlationId,
            );
            ctx.set('x-operation-id', result.operationId);
            return result.user;
          },
        },
        deactivateUser: {
          middlewares: [requirePermission('users:update-status')],
          handler: async (_id, ctx) => {
            ctx.set(
              'x-operation-id',
              await this.userServ.deactivate(_id, requirePrincipal(ctx), ctx.state.correlationId),
            );
          },
        },
        activateUser: {
          middlewares: [requirePermission('users:update-status')],
          handler: async (_id, ctx) => {
            ctx.set(
              'x-operation-id',
              await this.userServ.activate(_id, requirePrincipal(ctx), ctx.state.correlationId),
            );
          },
        },
        deleteUser: {
          middlewares: [requirePermission('users:delete')],
          handler: async (_id, ctx) => {
            ctx.set('x-operation-id', await this.userServ.delete(_id, requirePrincipal(ctx), ctx.state.correlationId));
          },
        },
      }),
    );
  }
}
