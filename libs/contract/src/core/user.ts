import { RoleAssignment, User } from '@erp-ocr/schema';
import { A, buildContract } from '@jig-software/trest-core';
import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

import { AuthAccountRes, AuthAccountListRes, LocalAccountInit } from '../auth/internalAccount';
import { ListPageRes } from '../shared/listPage';
import { ListQuery } from '../shared/listQuery';
import { SortSpec } from '../shared/sortSpec';
import { CoreApiError } from './errors';

export const UserRes = User.pick({
  _id: true,
  createdAt: true,
  updatedAt: true,
  name: true,
  status: true,
  roleAssignments: true,
}).extend({ authAccount: AuthAccountRes.nullable() });
export type UserRes = z.infer<typeof UserRes>;

export const UserListRes = User.pick({
  _id: true,
  createdAt: true,
  name: true,
  status: true,
  roleAssignments: true,
}).extend({ authAccount: AuthAccountListRes.nullable() });
export type UserListRes = z.infer<typeof UserListRes>;

export const UserSortSpec = SortSpec(['createdAt', 'name', 'status'] as const);
export const DEFAULT_USER_SORT = [['createdAt', -1]] as const;

export const UserListQuery = ListQuery({
  status: User.shape.status.optional(),
  sort: UserSortSpec.optional(),
});
export type UserListQuery = z.infer<typeof UserListQuery>;

export const UserPageRes = ListPageRes(UserListRes);
export type UserPageRes = z.infer<typeof UserPageRes>;

export const LocalUserInit = LocalAccountInit.extend({ name: User.shape.name });
export type LocalUserInit = z.infer<typeof LocalUserInit>;

export const UserProfilePatch = z.strictObject({ name: User.shape.name.trim().min(1).optional() });
export type UserProfilePatch = z.infer<typeof UserProfilePatch>;

export const UserRoleAssignmentsPatch = z.strictObject({ roleAssignments: z.array(RoleAssignment) });
export type UserRoleAssignmentsPatch = z.infer<typeof UserRoleAssignmentsPatch>;

export const userContr = buildContract((c) =>
  c
    .prefix('users')
    .parse((p) =>
      p.error
        .object(400, CoreApiError)
        .error.object(401, CoreApiError)
        .error.object(403, CoreApiError)
        .error.object(404, CoreApiError)
        .error.object(409, CoreApiError)
        .error.object(500, CoreApiError)
        .error.object(502, CoreApiError),
    )
    .endpoints({
      listUsers: (e) =>
        e
          .method('GET')
          .path('/')
          .prepare((p) => p.query(UserListQuery).annotate<[query: A]>())
          .parse((p) => p.success.object(200, UserPageRes)),
      createLocalUser: (e) =>
        e
          .method('POST')
          .path('/local')
          .prepare((p) => p.body.json(LocalUserInit).annotate<[input: A]>())
          .parse((p) => p.success.object(200, UserRes)),
      getUser: (e) =>
        e
          .method('GET')
          .path('/:_id')
          .prepare((p) => p.param('_id', objectId()).annotate<[_id: A]>())
          .parse((p) => p.success.object(200, UserRes)),
      updateUserProfile: (e) =>
        e
          .method('PATCH')
          .path('/:_id')
          .prepare((p) => p.param('_id', objectId()).body.json(UserProfilePatch).annotate<[_id: A, patch: A]>())
          .parse((p) => p.success.object(200, UserRes)),
      replaceUserRoleAssignments: (e) =>
        e
          .method('PUT')
          .path('/:_id/role-assignments')
          .prepare((p) => p.param('_id', objectId()).body.json(UserRoleAssignmentsPatch).annotate<[_id: A, patch: A]>())
          .parse((p) => p.success.object(200, UserRes)),
      deactivateUser: (e) =>
        e
          .method('POST')
          .path('/:_id/deactivate')
          .prepare((p) => p.param('_id', objectId()).annotate<[_id: A]>())
          .parse((p) => p.success.void(204)),
      activateUser: (e) =>
        e
          .method('POST')
          .path('/:_id/activate')
          .prepare((p) => p.param('_id', objectId()).annotate<[_id: A]>())
          .parse((p) => p.success.void(204)),
      deleteUser: (e) =>
        e
          .method('DELETE')
          .path('/:_id')
          .prepare((p) => p.param('_id', objectId()).annotate<[_id: A]>())
          .parse((p) => p.success.void(204)),
    }),
);
