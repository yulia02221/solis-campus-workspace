import { runRefresh } from './monitor.mjs'

const result = await runRefresh()
if (!result) {
  console.error('已有监控任务正在运行。')
  process.exitCode = 1
} else {
  console.log('官网检查完成。')
}
