// Lever: jobs.lever.co/<company>/<id>; the form is at .../apply. Lever forms usually carry an hCaptcha, which yields needs-you.
export default {
  name: 'lever',
  matches: (job) => /(^|\.)lever\.co$/.test(new URL(job.url).hostname),
  applyUrl: (job) => { const u = new URL(job.url); u.search = ''; u.pathname = u.pathname.replace(/\/+$/, '').replace(/\/apply$/, '') + '/apply'; return u.href; },
  form: ['form#application-form', 'form[action*="apply"]', 'form:has(input[type=file])'],
  submit: 'button[type=submit], #btn-submit, input[type=submit]',
  confirmed: (page) => /\/thanks\b/.test(page.url()) || page.locator('text=/application (was )?(successfully )?submitted|thanks for applying/i').first().isVisible().catch(() => false),
};
