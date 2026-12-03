import {createHash, randomUUID} from 'node:crypto';
import {claimSaleSlipEvidence} from '../../src/server/domain/sale-slip-evidence.js';

// The storage layer is represented by registered private objects. The domain
// claim is real, including its transaction and its link to the exact sale.
const uploads = new Map();

export function fixtureSaleSlip(ownerId) {
  if (!ownerId) throw Error('A fixture slip requires an uploader.');
  const id = randomUUID(), uri = 'private/' + id;
  uploads.set(uri, {id, owner_id:ownerId, sha256:createHash('sha256').update(id).digest('hex')});
  return [uri];
}

export function fixtureSaleSlipFiles(uris) {
  if (!Array.isArray(uris) || !uris.length || uris.some(uri => !uploads.has(uri))) {
    throw Object.assign(Error('Upload a valid private receipt photograph.'), {status:400});
  }
  return uris.map(uri => uploads.get(uri));
}

export function claimFixtureSaleSlips(context, stores, uris, source) {
  return claimSaleSlipEvidence(stores, {...source,userId:context.user.id}, fixtureSaleSlipFiles(uris));
}

export function bindFixtureSaleSlips(client) {
  client.claimSaleSlipPhotos = async (uris, source) => {
    const user = await client.auth.me();
    return claimFixtureSaleSlips({user}, client.asServiceRole.entities, uris, source);
  };
  return client;
}
