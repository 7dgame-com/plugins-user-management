import type { AxiosError } from 'axios'

// A single delayed retry is allowed only while the original read still owns
// the result. Authentication failures remain with the auth interceptor.
export async function retryTransientRead<T>(read: () => Promise<T>, current: () => boolean): Promise<T> {
  try {
    return await read()
  } catch (error) {
    const { response, code, config } = (error ?? {}) as AxiosError
    if (config?.method && config.method.toLowerCase() !== 'get') throw error
    const transient = response
      ? [408, 502, 503, 504].includes(response.status)
      : ['ERR_NETWORK', 'ECONNABORTED', 'ETIMEDOUT'].includes(code ?? '')
    if (!transient || !current()) throw error
    await new Promise((resolve) => setTimeout(resolve, 350))
    if (!current()) throw error
    return read()
  }
}
