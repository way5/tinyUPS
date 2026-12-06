// Generated using webpack-cli https://github.com/webpack/webpack-cli
const path = require('path');
const webpack = require('webpack');
const BrowserSyncPlugin = require('browser-sync-webpack-plugin');
const CssMinimizerPlugin = require('css-minimizer-webpack-plugin');
const CompressionPlugin = require('compression-webpack-plugin');
const HtmlWebpackPlugin = require('html-webpack-plugin');
const TerserWPPlugin = require('terser-webpack-plugin');
const MiniCssExtractPlugin = require('mini-css-extract-plugin');
const RemovePlugin = require('remove-files-webpack-plugin');
const pkg = require('./package.json');
const conf = require('./configure.json');

const isProduction = process.env.NODE_ENV === 'production';
const webDataDir = path.resolve(__dirname, 'web/data');

const plugins = [
    // Inject only version strings instead of bundling full package.json / configure.json
    new webpack.DefinePlugin({
        __UI_VER__: JSON.stringify(pkg.version),
        __FW_VER__: JSON.stringify(conf.version)
    }),
    new HtmlWebpackPlugin({
        filename: 'i.htm',
        template: 'web/src/index.html',
        minify: isProduction,
        hash: isProduction,
        chunks: ['c', 'i']
    }),
    new HtmlWebpackPlugin({
        filename: 's.htm',
        template: 'web/src/setup.html',
        minify: isProduction,
        hash: isProduction,
        chunks: ['c', 's']
    }),
    new HtmlWebpackPlugin({
        filename: 'l.htm',
        template: 'web/src/login.html',
        minify: isProduction,
        hash: isProduction,
        chunks: ['c', 'l']
    }),
    new HtmlWebpackPlugin({
        filename: 'e.htm',
        template: 'web/src/error.html',
        minify: isProduction,
        hash: isProduction,
        chunks: ['c', 'e']
    }),
    new MiniCssExtractPlugin(),
    new CompressionPlugin({
        test: /\.(js|css|svg|ico|htm)$/i,
        algorithm: 'gzip',
        compressionOptions: {
            level: 9
        },
        minRatio: 1,
        threshold: 0,
        filename: isProduction ? '[base]' : '[base].gz',
        deleteOriginalAssets: isProduction
    }),
    new RemovePlugin({
        after: {
            root: webDataDir,
            test: [
                {
                    folder: '.',
                    method: absoluteItemPath => /\.(gz|map)$/m.test(absoluteItemPath),
                    recursive: true
                }
            ],
            emulate: !isProduction,
            log: false,
            trash: false
        }
    })
];

if (!isProduction) {
    plugins.push(
        new BrowserSyncPlugin({
            host: 'localhost',
            port: 8880,
            server: {
                baseDir: [webDataDir]
            }
        })
    );
}

const config = {
    entry: {
        c: path.resolve(__dirname, 'web/src/common.js'),
        i: {
            import: path.resolve(__dirname, 'web/src/index.js'),
            dependOn: 'c'
        },
        s: {
            import: path.resolve(__dirname, 'web/src/setup.js'),
            dependOn: 'c'
        },
        l: {
            import: path.resolve(__dirname, 'web/src/login.js'),
            dependOn: 'c'
        },
        e: {
            import: path.resolve(__dirname, 'web/src/error.js'),
            dependOn: 'c'
        }
    },
    devtool: !isProduction ? 'source-map' : false,
    output: {
        clean: true,
        path: webDataDir,
        filename: '[name].js'
    },
    resolve: {
        modules: [path.resolve(__dirname, 'node_modules/')]
    },
    plugins,
    module: {
        rules: [
            {
                test: /\.(jsx?|tsx?)$/i,
                exclude: [/node_modules/, /web\/data/],
                use: [
                    {
                        loader: 'esbuild-loader',
                        options: {
                            target: 'es2020'
                        }
                    }
                ]
            },
            {
                test: /\.(jpe?g|png|gif|ico|svg)$/i,
                type: 'asset/resource',
                generator: {
                    filename: '[name][ext]'
                }
            },
            {
                test: /\.html$/i,
                loader: 'html-loader'
            },
            {
                test: /\.((c|sa|sc)ss)$/i,
                use: [
                    MiniCssExtractPlugin.loader,
                    'css-loader',
                    {
                        loader: 'postcss-loader',
                        options: {
                            postcssOptions: {
                                plugins: [
                                    require('@tailwindcss/nesting'),
                                    require('tailwindcss'),
                                    require('autoprefixer')
                                ]
                            }
                        }
                    },
                    'sass-loader'
                ]
            },
            {
                test: /\.(woff2)$/i,
                type: 'asset/resource',
                generator: {
                    filename: '[name][ext]'
                }
            }
        ]
    },
    optimization: {
        minimize: isProduction,
        minimizer: [
            new CssMinimizerPlugin({
                minimizerOptions: {
                    preset: [
                        'default',
                        {
                            discardComments: {
                                removeAll: true
                            }
                        }
                    ]
                }
            }),
            new TerserWPPlugin({
                minify: TerserWPPlugin.terserMinify,
                test: /\.js(\?.*)?$/i,
                terserOptions: {
                    ecma: 2020,
                    compress: {
                        passes: 2,
                        dead_code: true
                    },
                    format: {
                        comments: false
                    }
                },
                extractComments: false
            })
        ]
    }
};

module.exports = () => {
    config.mode = isProduction ? 'production' : 'development';
    return config;
};
