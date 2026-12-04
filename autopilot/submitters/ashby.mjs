// Ashby: jobs.ashbyhq.com/<company>/<id>; the form is at .../application.
export default {
  name: 'ashby',
  matches: (job) => /(^|\.)ashbyhq\.com$/.test(new URL(job.url).hostname),
  applyUrl: (job) => { const u = new URL(job.url); u.search = ''; u.pathname = u.pathname.replace(/\/+$/, '').replace(/\/application$/, '') + '/application'; return u.href; },
  form: ['form:has(input[type=file])', 'form', 'body'], // Ashby renders no <form> element
  submit: 'button[type=submit]',
  confirmed: (page) => page.locator('text=/application (was )?(successfully )?submitted|thank you for (applying|your application)/i').first().isVisible().catch(() => false),
};
