'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { runExecutor } = require('./executors.cjs');

const imageActions = new Set(['imageProjects', 'imageProjectRead', 'imageProjectSave', 'imagePreview', 'imageExport', 'imageCaptionPreview']);
const idPattern = /^[a-f0-9]{32}$/;

function createImageProjects(bridge, executor, profile, chooseFolder) {
  const folder = path.join(profile, 'image-projects');
  let running = false;

  async function projectsFolder() {
    await fs.mkdir(folder, { recursive: true });
    if ((await fs.lstat(folder)).isSymbolicLink()) throw new Error('图片工程目录不能是链接目录。');
    return folder;
  }

  async function readProject(id, signature) {
    if (typeof id !== 'string' || !idPattern.test(id)) throw new Error('图片工程无效。');
    const location = path.join(await projectsFolder(), id + '.kokimage');
    const info = await fs.lstat(location);
    if (!info.isFile() || info.size > 64 * 1024) throw new Error('图片工程文件无效。');
    const bytes = await fs.readFile(location);
    if (signature && 'sha256:' + createHash('sha256').update(bytes).digest('hex') !== signature) throw new Error('图片工程已变化，请重新读取并确认修改。');
    const project = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
    if (project?.version !== 1 || project.id !== id || typeof project.recipe?.name !== 'string'
        || !Array.isArray(project.recipe.outputs) || project.recipe.outputs.length < 1 || project.recipe.outputs.length > 3
        || project.recipe.outputs.some(output => !Number.isInteger(output?.width) || !Number.isInteger(output?.height)) || !Array.isArray(project.sources)
        || project.sources.length < 1 || project.sources.length > 12
        || project.sources.some(source => !idPattern.test(source?.id) || !/^sha256:[a-f0-9]{64}$/.test(source?.signature))) {
      throw new Error('图片工程格式无效。');
    }
    return project;
  }

  async function listProjects() {
    const names = await fs.readdir(await projectsFolder(), { withFileTypes: true });
    const projects = [];
    for (const entry of names) {
      if (!entry.isFile() || !/^[a-f0-9]{32}\.kokimage$/.test(entry.name)) continue;
      const item = await readProject(path.parse(entry.name).name).catch(() => null);
      if (item) projects.push({ id: item.id, name: item.recipe.name, created: item.created });
    }
    return projects.sort((a, b) => String(b.created).localeCompare(String(a.created)));
  }

  async function sourceFiles(ids, project) {
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 12 || new Set(ids).size !== ids.length
        || ids.some(id => typeof id !== 'string' || !idPattern.test(id))) throw new Error('请选择 1 至 12 张图片。');
    const expected = new Map(project?.sources.map(source => [source.id, source.signature]));
    return Promise.all(ids.map(async id => {
      if (project && !expected.has(id)) throw new Error('图片来源与当前工程不一致。');
      const meta = await bridge.call('bridge.resolveMedia', { type: 'file', id });
      if (meta?.status !== 200 || meta.kind !== 'photo' || !['JPG', 'JPEG', 'PNG', 'WEBP'].includes(meta.ext?.toUpperCase()) || !meta.path) {
        throw new Error('请选择资料库中的 JPEG、PNG 或 WebP 图片。');
      }
      return { id, name: path.parse(meta.path).name, file: meta.path, signature: expected.get(id) };
    }));
  }

  const run = (request, timeout = 30_000) => runExecutor(executor, request, { timeout, label: 'Image processing' });

  async function saveProject(captured) {
    const directory = await projectsFolder();
    const id = randomUUID().replace(/-/g, '');
    const project = { version: 1, id, created: new Date().toISOString(), ...captured };
    const temp = path.join(directory, id + '.tmp');
    try {
      await fs.writeFile(temp, JSON.stringify(project, null, 2), { flag: 'wx' });
      await fs.rename(temp, path.join(directory, id + '.kokimage'));
    } finally {
      await fs.rm(temp, { force: true });
    }
    return project;
  }

  async function exportImages(captured, inputs, index) {
    const selectedFolder = await chooseFolder();
    if (!selectedFolder) return { cancelled: true };
    const root = await fs.realpath(selectedFolder);
    const stage = await fs.mkdtemp(path.join(root, '.kok-images-'));
    const output = path.join(root, 'kok-images-' + randomUUID().slice(0, 8));
    let complete = false;
    try {
      const signatures = new Map(captured.sources.map(source => [source.id, source.signature]));
      const result = await run({ operation: 'export', recipe: captured.recipe, index, directory: stage,
        sources: inputs.map(source => ({ ...source, signature: signatures.get(source.id) })) }, 150_000);
      await fs.rename(stage, output);
      complete = true;
      return { directory: output, files: result.files };
    } finally {
      if (!complete) {
        for (const entry of await fs.readdir(stage)) await fs.unlink(path.join(stage, entry));
        await fs.rmdir(stage);
      }
    }
  }

  return async (action, args) => {
    if (action === 'imageProjects') return listProjects();
    if (action === 'imageProjectRead') return readProject(args.id);
    if (running) throw new Error('正在处理图片，请稍候。');
    running = true;
    try {
      if (action === 'imageCaptionPreview') {
        if (typeof args.signature !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(args.signature)) throw new Error('图片工程版本无效。');
        const project = await readProject(args.id, args.signature);
        const sources = await sourceFiles([project.sources[0].id], project);
        return await run({ operation: 'caption_preview', recipe: project.recipe, sources, output: args.output, changes: args.caption });
      }
      const project = args.projectId ? await readProject(args.projectId) : null;
      const inputs = await sourceFiles(args.ids, project);
      if (action === 'imagePreview') return await run({ operation: 'preview', recipe: args.recipe, sources: inputs, index: args.index });
      const captured = await run({ operation: 'capture', recipe: args.recipe, sources: inputs });
      if (action === 'imageProjectSave') return await saveProject(captured);
      return await exportImages(captured, inputs, args.index);
    } finally {
      running = false;
    }
  };
}

module.exports = { createImageProjects, imageActions };
