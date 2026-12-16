import type { LocalCredentials } from '@erp-ocr/contract/auth';
import { AuthAccountRepository, AuthIdentityRepository, LocalCredentialRepository } from '@erp-ocr/db/auth';
import type { AuthIdentity } from '@erp-ocr/schema';
import { Inject } from '@jig-software/mini-di';

import { verifyPassword } from './password';

export class LocalAuthProvider {
  readonly id = 'local';
  @Inject() declare private authIdentityRepository: AuthIdentityRepository;
  @Inject() declare private authAccountRepository: AuthAccountRepository;
  @Inject() declare private localCredentialRepository: LocalCredentialRepository;

  async verify(credentials: LocalCredentials): Promise<Pick<AuthIdentity, 'provider' | 'subject'> | null> {
    const credential = await this.localCredentialRepository.findOne({ username: credentials.username });
    const account = credential
      ? await this.authAccountRepository.findOne({ _id: credential.accountId, status: 'active' })
      : null;
    const valid = await verifyPassword(credentials.password, account && credential ? credential.passwordHash : null);
    const identity = account
      ? await this.authIdentityRepository.findOne({
          provider: this.id,
          subject: credentials.username,
          accountId: account._id,
        })
      : null;
    return valid && identity ? { provider: this.id, subject: identity.subject } : null;
  }
}
