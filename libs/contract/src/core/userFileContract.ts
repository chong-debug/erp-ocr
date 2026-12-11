import { A, buildContract } from '@jig-software/trest-core';
import { objectId } from '@jig-software/zod-bson';

import { CoreApiError } from './errors';

/** Uploaded file content, served inline so source PDFs open in the browser; follows saferp `userFileContract`. */
export const userFileContract = buildContract((c) =>
  c
    .prefix('/user-files')
    .parse((p) => p.error.object(401, CoreApiError).error.object(403, CoreApiError).error.object(404, CoreApiError))
    .endpoints({
      downloadUserFile: (e) =>
        e
          .method('GET')
          .summary('Download an uploaded file')
          .path('/:_id/content')
          .prepare((p) => p.param('_id', objectId()).annotate<[id: A]>())
          .parse((p) => p.success.file(200)),
    }),
);
