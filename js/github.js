/* MVGM Procesbord – kleine client voor de GitHub REST API */
(function () {
  'use strict';
  const WB = (window.WB = window.WB || {});
  const U = WB.util;
  const API = 'https://api.github.com';

  class GitHubError extends Error {
    constructor(message, status, data) {
      super(message);
      this.status = status;
      this.data = data;
    }
  }

  const encPath = (p) => p.split('/').map(encodeURIComponent).join('/');

  class GitHubClient {
    constructor({ owner, repo, token }) {
      this.owner = owner;
      this.repo = repo;
      this.token = token;
    }
    get base() {
      return `${API}/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}`;
    }

    async request(method, path, { body, etag } = {}) {
      const headers = { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + this.token };
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      if (etag) headers['If-None-Match'] = etag;
      let res;
      try {
        res = await fetch(path.startsWith('http') ? path : this.base + path, {
          method,
          headers,
          body: body !== undefined ? JSON.stringify(body) : undefined,
          cache: 'no-store',
        });
      } catch (e) {
        const err = new GitHubError('Geen verbinding met GitHub.', 0);
        err.network = true;
        throw err;
      }
      if (res.status === 304) return { status: 304, notModified: true, etag };
      const text = await res.text();
      let data = null;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch (e) {
          data = text;
        }
      }
      if (!res.ok) {
        const msg = (data && data.message) || res.statusText || 'GitHub-fout';
        const err = new GitHubError(msg, res.status, data);
        const ra = res.headers.get('Retry-After');
        const rem = res.headers.get('X-RateLimit-Remaining');
        const reset = res.headers.get('X-RateLimit-Reset');
        err.rateLimited = res.status === 429 || (res.status === 403 && (rem === '0' || /rate limit|abuse/i.test(msg)));
        if (err.rateLimited) {
          if (ra) err.retryAfter = parseInt(ra, 10) * 1000;
          else if (rem === '0' && reset) err.retryAfter = Math.max(1000, parseInt(reset, 10) * 1000 - Date.now());
          else err.retryAfter = 60000;
        }
        throw err;
      }
      return { status: res.status, data, etag: res.headers.get('ETag') };
    }

    getRepo() {
      return this.request('GET', '');
    }

    async getFile(path, ref, etag) {
      const r = await this.request('GET', `/contents/${encPath(path)}?ref=${encodeURIComponent(ref)}`, { etag });
      if (r.notModified) return r;
      const d = r.data;
      if (!d || Array.isArray(d) || d.type !== 'file') throw new GitHubError('Onverwacht antwoord van GitHub.', 500, d);
      let b64 = d.content;
      if ((!b64 || d.encoding === 'none') && d.size > 0) {
        const blob = await this.request('GET', `/git/blobs/${d.sha}`);
        b64 = blob.data.content;
      }
      return { sha: d.sha, text: U.b64ToUtf8(b64 || ''), etag: r.etag };
    }

    async putFile(path, text, { branch, sha, message }) {
      const body = { message, content: U.utf8ToB64(text), branch };
      if (sha) body.sha = sha;
      const r = await this.request('PUT', `/contents/${encPath(path)}`, { body });
      return { sha: r.data.content.sha, commit: r.data.commit && r.data.commit.sha };
    }

    // Zet een branch (opnieuw) op één losse commit zonder voorgeschiedenis.
    async writeOrphanBranch(branch, files, message, { isNew = false } = {}) {
      const tree = await this.request('POST', '/git/trees', {
        body: { tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })) },
      });
      const commit = await this.request('POST', '/git/commits', { body: { message, tree: tree.data.sha, parents: [] } });
      const sha = commit.data.sha;
      const create = () => this.request('POST', '/git/refs', { body: { ref: 'refs/heads/' + branch, sha } });
      const force = () => this.request('PATCH', `/git/refs/heads/${encPath(branch)}`, { body: { sha, force: true } });
      try {
        await (isNew ? create() : force());
      } catch (e) {
        if (e.status === 422 || e.status === 404) await (isNew ? force() : create());
        else throw e;
      }
      const shas = {};
      for (const t of tree.data.tree || []) shas[t.path] = t.sha;
      return shas;
    }

    async deleteBranch(branch) {
      try {
        await this.request('DELETE', `/git/refs/heads/${encPath(branch)}`);
      } catch (e) {
        if (e.status !== 422 && e.status !== 404) throw e;
      }
    }
  }

  WB.GitHubClient = GitHubClient;
  WB.github = {
    describeError(e) {
      if (!e) return 'Onbekende fout.';
      if (e.network) return 'Geen verbinding met GitHub. Controleer je internetverbinding.';
      if (e.rateLimited) return 'GitHub-limiet bereikt. Even geduld; er wordt automatisch opnieuw geprobeerd.';
      switch (e.status) {
        case 401:
          return 'De GitHub-token is ongeldig of verlopen. Vraag de beheerder de token te vernieuwen.';
        case 403:
          return 'Geen toegang: de token mist het recht "Contents: Read and write", of de organisatie heeft de token nog niet goedgekeurd.';
        case 404:
          return 'Niet gevonden: controleer eigenaar en repository, en of de token toegang heeft tot deze repository.';
        case 409:
          return 'Conflict met een gelijktijdige wijziging. Probeer het opnieuw.';
        case 422:
          return 'GitHub weigerde de wijziging: ' + (e.message || '');
        default:
          return e.message || 'Onbekende fout.';
      }
    },
  };
})();
