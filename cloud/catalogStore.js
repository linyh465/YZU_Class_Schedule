import { Storage } from '@google-cloud/storage';

export const VERSION_PATTERN = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
export const CATALOG_FILE_PATTERN = /^(?:available_terms|current_term|(?:courses|course_metadata|course_changes|allCourseDetails)_\d{3}_[1-3])\.json$/;
const HEAD_FILE = 'head.json';

export function catalogBucket() {
  if (!process.env.CATALOG_BUCKET) throw new Error('CATALOG_BUCKET is required');
  return new Storage().bucket(process.env.CATALOG_BUCKET);
}

export function parseHead(data) {
  const head = JSON.parse(String(data));
  if (head?.schemaVersion !== 1 || !VERSION_PATTERN.test(head.version)
    || !Array.isArray(head.files) || !head.files.every((name) => CATALOG_FILE_PATTERN.test(name))
    || !head.files.includes('current_term.json') || !head.files.includes('available_terms.json')) {
    throw new Error('Invalid catalog head');
  }
  return head;
}

export async function readHead(bucket) {
  let metadata;
  try {
    [metadata] = await bucket.file(HEAD_FILE).getMetadata();
  } catch (error) {
    if (Number(error.code) === 404) return { head: null, generation: 0 };
    throw error;
  }

  const { generation } = metadata;
  const [data] = await bucket.file(HEAD_FILE, { generation }).download();
  return { head: parseHead(data), generation };
}

export function catalogObjectName(version, file) {
  if (!VERSION_PATTERN.test(version) || !CATALOG_FILE_PATTERN.test(file)) {
    throw new Error('Invalid catalog object');
  }
  return `versions/${version}/${file}`;
}

export async function publishHead(bucket, head, previousGeneration) {
  await bucket.file(HEAD_FILE).save(JSON.stringify(head), {
    contentType: 'application/json',
    resumable: false,
    preconditionOpts: { ifGenerationMatch: previousGeneration },
  });
}
