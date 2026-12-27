import { isPortTaken, runningInstance, stopInstance } from './void-process.mjs'

// Item 3.46: what `Stop Void.cmd` runs. The database is left alone: the
// owner's AI uses it directly, whether or not Void's pages are open.
const instance = await runningInstance()
if (instance?.managed && instance.ours) {
  await stopInstance(instance)
  console.log('Void 已停止。数据都还在。 / Void has stopped. Your data is safe.')
} else if (instance || (await isPortTaken())) {
  console.log('Void 在另一个窗口里运行，请直接关掉那个窗口。 / Void is running in a window of its own. Close that window instead.')
} else {
  console.log('Void 没有在运行。 / Void is not running.')
}
