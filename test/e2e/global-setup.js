// One server on one port with one database serves every spec file and both projects. A second
// worker writes into it while another worker's test counts on it (a revision moved by someone
// else's task, a token row of the same name revoked, two tasks made in the same millisecond), and
// a server and a browser per worker would cost memory this suite's machines do not have.
export const ONE_WORKER = 'One server and one database serve every test: run with one worker (see README).';

export default function globalSetup(config) {
  if (config.workers !== 1) throw new Error(ONE_WORKER);
}
