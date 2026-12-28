/** Stands in for the server actions: the page has no server to call. */
const unavailable = () => Promise.reject(new Error('No server in this page'))
export const getCategories = unavailable
