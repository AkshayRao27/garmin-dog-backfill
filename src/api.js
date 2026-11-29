// Same-origin calls to Garmin Connect's own web API, using the page's session.
// These endpoints are undocumented; the request shapes were measured from the web app.

export class ApiError extends Error {
  constructor(kind, status, message) {
    super(message || `${kind} (HTTP ${status})`);
    this.name = 'ApiError';
    this.kind = kind; // 'auth' | 'rateLimit' | 'http' | 'notJson'
    this.status = status;
  }
}

export function getCsrfToken(doc) {
  const meta = doc.querySelector('meta[name="csrf-token"]');
  return meta && meta.content ? meta.content : null;
}

const PAGE = 100;

// Ids come from Garmin's own list, but check anyway so nothing else can end up in the path.
function activityPath(id) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new ApiError('http', 0, `Not an activity id: ${id}`);
  return `/gc-api/activity-service/activity/${id}`;
}

function errorFor(status) {
  if (status === 401 || status === 403) return new ApiError('auth', status);
  if (status === 429) return new ApiError('rateLimit', status);
  return new ApiError('http', status);
}

export function createApi({ fetch, csrfToken }) {
  const headers = () => ({
    'Accept': 'application/json',
    'Content-Type': 'application/json',
    'connect-csrf-token': csrfToken,
    'X-Requested-With': 'XMLHttpRequest',
  });

  async function request(url, init = {}) {
    const res = await fetch(url, { credentials: 'same-origin', ...init, headers: { ...headers(), ...init.headers } });
    if (!res.ok) throw errorFor(res.status);
    return res;
  }

  // An expired session can answer 200 with the HTML login page instead of JSON.
  async function json(url, init) {
    const res = await request(url, init);
    const type = res.headers.get('content-type') || '';
    if (!type.includes('json')) throw new ApiError('notJson', res.status);
    return res.json();
  }

  return {
    async listActivities(onPage) {
      const all = [];
      for (let start = 0; ; start += PAGE) {
        const page = await json(`/gc-api/activitylist-service/activities/search/activities?start=${start}&limit=${PAGE}`);
        all.push(...page);
        if (onPage) onPage(all.length);
        if (page.length < PAGE) return all;
      }
    },

    async getActivity(id) {
      return json(activityPath(id));
    },

    // A plain POST is refused (405); the web app tunnels PUT through this header.
    // Fields left out of the body are left alone, so dog and name can go in one request.
    async updateActivity(id, { dogProfileIds, activityName } = {}) {
      const path = activityPath(id);
      const body = { activityId: id };
      if (activityName !== undefined) body.activityName = activityName;
      if (dogProfileIds !== undefined) body.metadataDTO = { hasDog: dogProfileIds.length > 0, dogProfileIds };
      if (Object.keys(body).length === 1) throw new Error('Nothing to change on this activity.');
      await request(path, { method: 'POST', headers: { 'X-HTTP-Method-Override': 'PUT' }, body: JSON.stringify(body) });
    },

    // Dog names live in the family profile service, not in animal-service.
    async listDogs() {
      const pets = await json('/gcx-api/family-api/profile-service/profile/pets?status=active');
      return pets.filter((p) => p.species === 'dog').map((p) => ({ id: p.id, name: p.name, nickname: p.nickname }));
    },
  };
}
