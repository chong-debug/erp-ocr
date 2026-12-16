import { userContract } from '@erp-ocr/contract/core';
import { Controller } from '@jig-software/koa-di';
import { Inject } from '@jig-software/mini-di';

import { assertPermission, requirePrincipal, userPass } from '../auth/accessControl';
import { UserService } from '../providers/UserService';

export class UserController extends Controller {
  @Inject() declare private userService: UserService;

  constructor() {
    super();
    this.implement(userContract, (r) =>
      r.middlewares(userPass).handlers({
        listUsers: {
          handler: (query, ctx) => {
            assertPermission(ctx, 'users:read');
            return this.userService.listUsers(query);
          },
        },
        createLocalUser: {
          handler: async (input, ctx) => {
            assertPermission(ctx, 'users:create');
            const result = await this.userService.create(input, requirePrincipal(ctx), ctx.state.correlationId);
            ctx.set('x-operation-id', result.operationId);
            return result.user;
          },
        },
        getUser: {
          handler: (_id, ctx) => {
            assertPermission(ctx, 'users:read');
            return this.userService.get(_id);
          },
        },
        updateUserProfile: {
          handler: async (_id, patch, ctx) => {
            assertPermission(ctx, 'users:update-profile');
            const result = await this.userService.updateProfile(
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
          handler: async (_id, patch, ctx) => {
            assertPermission(ctx, 'users:update-role-assignment');
            const result = await this.userService.replaceRoleAssignments(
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
          handler: async (_id, ctx) => {
            assertPermission(ctx, 'users:update-status');
            ctx.set(
              'x-operation-id',
              await this.userService.deactivate(_id, requirePrincipal(ctx), ctx.state.correlationId),
            );
          },
        },
        activateUser: {
          handler: async (_id, ctx) => {
            assertPermission(ctx, 'users:update-status');
            ctx.set(
              'x-operation-id',
              await this.userService.activate(_id, requirePrincipal(ctx), ctx.state.correlationId),
            );
          },
        },
        deleteUser: {
          handler: async (_id, ctx) => {
            assertPermission(ctx, 'users:delete');
            ctx.set(
              'x-operation-id',
              await this.userService.delete(_id, requirePrincipal(ctx), ctx.state.correlationId),
            );
          },
        },
      }),
    );
  }
}
