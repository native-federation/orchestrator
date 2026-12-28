const esbuild = require('esbuild');
const fs = require('fs/promises');
const path = require('path');
const { execSync } = require('child_process');

const PATHS = {
  src: 'src',
  dist: 'dist',
  lib: path.join('src', 'lib'),
  scripts: path.join('src', 'scripts'),
  tsconfigTypes: 'tsconfig.build.json',
};

const OUTPUT_PATHS = {
  fesm2022: path.join('dist', 'fesm2022'),
  quickstart: path.join('dist'),
  nodeLoader: path.join('dist', 'node-loader'),
};

const FILES_TO_COPY = ['README.md', 'LICENSE.md'];
const PACKAGE_NAME = '@softarc/native-federation-orchestrator';

const logger = {
  info: msg => console.log(`ℹ️  ${msg}`),
  success: msg => console.log(`✅ ${msg}`),
  warn: msg => console.warn(`⚠️ ${msg}`),
  error: msg => console.error(`❌ ${msg}`),
  start: msg => console.log(`🚀 ${msg}`),
  complete: msg => console.log(`✨ ${msg}`)
};

const createBaseConfig = () => ({
  platform: 'browser',
  define: { __NF_ORCHESTRATOR_VERSION__: JSON.stringify(require('./package.json').version) },
  format: 'esm',
  resolveExtensions: ['.ts', '.js'],
  minify: false,
  treeShaking: true,
  metafile: true,
  splitting: false,
});

const fsUtils = {
  ensureDir: async (dir) => {
    try {
      await fs.mkdir(dir, { recursive: true });
      return true;
    } catch (err) {
      logger.warn(`Could not create ${dir}: ${err.message}`);
      return false;
    }
  },
  removeDir: async (dir) => {
    try {
      await fs.rm(dir, { force: true, recursive: true });
      return true;
    } catch (err) {
      logger.warn(`Could not remove ${dir}: ${err.message}`);
      return false;
    }
  },
  copyFile: async (src, dest) => {
    try {
      await fs.copyFile(src, dest);
      return true;
    } catch (err) {
      logger.warn(`Could not copy ${src}: ${err.message}`);
      return false;
    }
  }
};

async function generateBundles() {
  const baseConfig = createBaseConfig();
  
  const builds = {
    '@softarc/native-federation-orchestrator': {
      ...baseConfig,
      entryPoints: ['src/lib/index.ts'],
      outfile: path.join(OUTPUT_PATHS.fesm2022, `${PACKAGE_NAME}.mjs`),
      bundle: true,
      sourcemap: true
    },
    
    '@softarc/native-federation-orchestrator/sdk': {
      ...baseConfig,
      entryPoints: ['src/lib/sdk.index.ts'],
      outfile: path.join(OUTPUT_PATHS.fesm2022, 'sdk.mjs'),
      bundle: true,
      sourcemap: true
    },
    
    '@softarc/native-federation-orchestrator/options': {
      ...baseConfig,
      entryPoints: ['src/lib/options.index.ts'],
      outfile: path.join(OUTPUT_PATHS.fesm2022, 'options.mjs'),
      bundle: true,
      sourcemap: true
    },


    '@softarc/native-federation-orchestrator/audit': {
      ...baseConfig,
      entryPoints: ['src/lib/audit.index.ts'],
      outfile: path.join(OUTPUT_PATHS.fesm2022, 'audit.mjs'),
      bundle: true,
      sourcemap: true
    },

    '@softarc/native-federation-orchestrator/module-federation': {
      ...baseConfig,
      entryPoints: ['src/lib/module-federation.index.ts'],
      outfile: path.join(OUTPUT_PATHS.fesm2022, 'module-federation.mjs'),
      bundle: true,
      sourcemap: true
    },

    '@softarc/native-federation-orchestrator/v4': {
      ...baseConfig,
      entryPoints: ['src/lib/v4.index.ts'],
      outfile: path.join(OUTPUT_PATHS.fesm2022, 'v4.mjs'),
      bundle: true,
      sourcemap: true
    },

    '@softarc/native-federation-orchestrator/import-graph': {
      ...baseConfig,
      entryPoints: ['src/lib/import-graph.index.ts'],
      outfile: path.join(OUTPUT_PATHS.fesm2022, 'import-graph.mjs'),
      bundle: true,
      sourcemap: true
    },

    '@softarc/native-federation-orchestrator/quickstart': {
      ...baseConfig,
      entryPoints: [path.join(PATHS.scripts, "quickstart.ts")],
      outfile: path.join(OUTPUT_PATHS.quickstart, `quickstart.mjs`),
      bundle: true,
      sourcemap: false,
      minify: true
    },

    '@softarc/native-federation-orchestrator/quickstart-v5': {
      ...baseConfig,
      entryPoints: [path.join(PATHS.scripts, "quickstart-v5.ts")],
      outfile: path.join(OUTPUT_PATHS.quickstart, `quickstart-v5.mjs`),
      bundle: true,
      sourcemap: false,
      minify: true
    },

    '@softarc/native-federation-orchestrator/node': {
      ...baseConfig,
      platform: 'node',
      target: 'node22',
      entryPoints: ['src/lib/node.index.ts'],
      outfile: path.join(OUTPUT_PATHS.fesm2022, 'node.mjs'),
      bundle: true,
      sourcemap: true
    },

    '@softarc/native-federation-orchestrator/node-loader': {
      ...baseConfig,
      platform: 'node',
      target: 'node22',
      entryPoints: ['src/scripts/node-loader.ts'],
      outfile: path.join(OUTPUT_PATHS.nodeLoader, 'loader.mjs'),
      bundle: true,
      sourcemap: true
    },
  };

  return builds;
}

function generatePackageExports() {
  return {
    exports: {
      "./package.json": { "default": "./package.json" },
      "./quickstart.mjs": {
        "default": "./quickstart.mjs"
      },

      "./quickstart-v5.mjs": {
        "default": "./quickstart-v5.mjs"
      },

      ".": {
        "types": "./types/lib/index.d.ts",
        "default": "./fesm2022/@softarc/native-federation-orchestrator.mjs"
      },
      
      "./sdk": {
        "types": "./types/lib/sdk.index.d.ts", 
        "default": "./fesm2022/sdk.mjs"
      },

      "./options": {
        "types": "./types/lib/options.index.d.ts",
        "default": "./fesm2022/options.mjs"
      },

      "./audit": {
        "types": "./types/lib/audit.index.d.ts",
        "default": "./fesm2022/audit.mjs"
      },

      "./module-federation": {
        "types": "./types/lib/module-federation.index.d.ts",
        "default": "./fesm2022/module-federation.mjs"
      },

      "./v4": {
        "types": "./types/lib/v4.index.d.ts",
        "default": "./fesm2022/v4.mjs"
      },

      "./import-graph": {
        "types": "./types/lib/import-graph.index.d.ts",
        "default": "./fesm2022/import-graph.mjs"
      },

      "./node": {
        "types": "./types/lib/node.index.d.ts",
        "default": "./fesm2022/node.mjs"
      },

      "./node-loader/loader.mjs": {
        "default": "./node-loader/loader.mjs"
      }
    },
    
    typings: "./types/lib/index.d.ts",
    module: './fesm2022/@softarc/native-federation-orchestrator.mjs', 
    type: 'module',
    sideEffects: false
  };
}

async function generateTypes() {
  logger.info('Generating declaration files...');
  try {
    execSync(`tsc -p ${PATHS.tsconfigTypes}`, { stdio: 'inherit' });
    logger.success('Types generated');
    
    await fixDeclarationImports();
    
    return true;
  } catch (err) {
    throw new Error(`Failed to generate declaration files: ${err.message}`);
  }
}

async function fixDeclarationImports() {
  logger.info('Fixing declaration file imports...');
  
  try {
    await processDirectory(path.join('dist', 'types'));
    logger.success('Declaration imports fixed');
  } catch (err) {
    logger.warn(`Could not fix declaration imports: ${err.message}`);
  }
}

async function processDirectory(dirPath) {
  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    
    if (entry.isDirectory()) {
      await processDirectory(fullPath);
    } else if (entry.isFile() && entry.name.endsWith('.d.ts')) {
      await fixImportsInFile(fullPath);
    }
  }
}

async function fixImportsInFile(filePath) {
  try {
    const content = await fs.readFile(filePath, 'utf8');
    
    const importRegex = /(?:from\s+['"`])(lib\/[^'"`\s]+)(?:['"`])/g;
    const exportRegex = /(?:export\s+.*?\s+from\s+['"`])(lib\/[^'"`\s]+)(?:['"`])/g;
    
    let updatedContent = content;
    let hasChanges = false;
    
    updatedContent = updatedContent.replace(importRegex, (match, libPath) => {
      const relativePath = convertLibPathToRelative(filePath, libPath);
      hasChanges = true;
      return match.replace(libPath, relativePath);
    });
    
    updatedContent = updatedContent.replace(exportRegex, (match, libPath) => {
      const relativePath = convertLibPathToRelative(filePath, libPath);
      hasChanges = true;
      return match.replace(libPath, relativePath);
    });
    
    if (hasChanges) {
      await fs.writeFile(filePath, updatedContent, 'utf8');
    }
  } catch (err) {
    logger.warn(`Could not process ${filePath}: ${err.message}`);
  }
}

function convertLibPathToRelative(declarationFilePath, libPath) {
  const pathWithoutLib = libPath.replace(/^lib\//, '');
  
  const declarationDir = path.dirname(declarationFilePath);
  
  const targetPath = path.join('dist', 'types', 'lib', pathWithoutLib);
  
  let relativePath = path.relative(declarationDir, targetPath);
  
  relativePath = relativePath.replace(/\\/g, '/');
  
  if (!relativePath.startsWith('.') && !relativePath.startsWith('/')) {
    relativePath = './' + relativePath;
  }
  
  return relativePath;
}

async function updatePackageJson() {
  try {
    const pkg = JSON.parse(await fs.readFile('package.json', 'utf8'));
    const packageUpdates = generatePackageExports();
    
    const distPkg = { ...pkg, ...packageUpdates };
    delete distPkg.scripts;
    delete distPkg.devDependencies;
    delete distPkg.devEngines;

    await fs.writeFile(
      path.join(PATHS.dist, 'package.json'),
      JSON.stringify(distPkg, null, 2)
    );
    return true;
  } catch (err) {
    logger.error(`Failed to update package.json: ${err.message}`);
    return false;
  }
}

async function setupDistDirectory() {
  await fsUtils.removeDir(PATHS.dist);
  
  const dirs = [
    PATHS.dist,
    OUTPUT_PATHS.fesm2022,
    OUTPUT_PATHS.quickstart,
    OUTPUT_PATHS.nodeLoader
  ];
  
  const dirResults = await Promise.all(dirs.map(dir => fsUtils.ensureDir(dir)));
  return dirResults.every(Boolean);
}

const V4_DIR = 'src/lib/v4/';
const V4_ENTRY = `${PACKAGE_NAME}/v4`;

// Exactly these bundles hold an optional part.
const QUICKSTART = `${PACKAGE_NAME}/quickstart`;
const OPTIONAL_PARTS = [
  { dir: V4_DIR, bundles: [V4_ENTRY, QUICKSTART] },
  {
    dir: 'src/lib/import-graph/',
    bundles: [
      PACKAGE_NAME,
      `${PACKAGE_NAME}/import-graph`,
      QUICKSTART,
      `${PACKAGE_NAME}/quickstart-v5`,
    ],
  },
];

function checkOptionalParts(metafiles) {
  const errors = [];
  for (const [name, { metafile, entryPoints }] of Object.entries(metafiles)) {
    // The outputs' inputs, not metafile.inputs: a file tree-shaken away is in the graph but not the bundle.
    const inputs = Object.values(metafile.outputs).flatMap(output =>
      Object.keys(output.inputs).filter(input => output.inputs[input].bytesInOutput > 0)
    );
    for (const { dir, bundles } of OPTIONAL_PARTS) {
      const bundled = inputs.filter(input => input.startsWith(dir));
      if (bundles.includes(name) && bundled.length === 0) errors.push(`${name} lacks ${dir}`);
      if (!bundles.includes(name)) errors.push(...bundled.map(input => `${name} bundles ${input}`));
    }
    for (const input of inputs) {
      if (name === V4_ENTRY && !input.startsWith(V4_DIR) && !entryPoints.includes(input))
        errors.push(`${name} bundles ${input}, outside ${V4_DIR}`);
    }
  }
  if (errors.length > 0) throw new Error(`optional parts:\n${errors.join('\n')}`);
}

// A host that only imports createInitFederation must be able to drop the import graph loader.
async function checkLoaderIsDroppable() {
  const bundleOf = async name => {
    const { outputFiles } = await esbuild.build({
      stdin: {
        contents: `export { ${name} } from './${OUTPUT_PATHS.fesm2022}/${PACKAGE_NAME}.mjs';`,
        resolveDir: __dirname,
      },
      bundle: true,
      format: 'esm',
      write: false,
    });
    return outputFiles[0].text;
  };
  const holdsLoader = text => text.includes('"bad-name"');
  if (!holdsLoader(await bundleOf('initFederation')))
    throw new Error('initFederation lacks the import graph loader');
  if (holdsLoader(await bundleOf('createInitFederation')))
    throw new Error('createInitFederation keeps the import graph loader');
}

async function runBuilds(configs) {
  const metafiles = {};
  const buildPromises = Object.entries(configs).map(async ([name, config]) => {
    try {
      const result = await esbuild.build(config);
      metafiles[name] = { metafile: result.metafile, entryPoints: config.entryPoints };
      
      if (result.metafile && config.outfile) {
        const { outputs } = result.metafile;
        const outputFile = Object.keys(outputs)[0];
        if (outputFile) {
          const sizeKB = (outputs[outputFile].bytes / 1024).toFixed(1);
          logger.success(`${name}: ${sizeKB}KB`);
        }
      }
      
      return true;
    } catch (err) {
      logger.error(`${name}: ${err.message}`);
      return false;
    }
  });
  
  const results = await Promise.all(buildPromises);
  if (!results.every(Boolean)) throw new Error('a bundle failed');
  checkOptionalParts(metafiles);
  await checkLoaderIsDroppable();
}

async function copyProjectFiles() {
  const copyPromises = FILES_TO_COPY.map(file => 
    fsUtils.copyFile(file, path.join(PATHS.dist, file))
  );
  
  await Promise.all(copyPromises);
}

async function build() {
  try {
    logger.start('Starting build...');
    
    await setupDistDirectory();
    
    await Promise.all([
      generateTypes(),
      (async () => {
        const bundleConfigs = await generateBundles();
        await runBuilds(bundleConfigs);
      })()
    ]);
    
    await Promise.all([
      updatePackageJson(),
      copyProjectFiles()
    ]);
    
    logger.complete('Build successful!');
  } catch (error) {
    logger.error(`Build failed: ${error.message}`);
    process.exit(1);
  }
}

build();