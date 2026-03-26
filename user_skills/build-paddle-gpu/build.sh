#!/bin/bash
# =============================================================================
# PaddlePaddle GPU 编译安装脚本
# 用法: bash build_paddlepaddle_gpu.sh [PY_VERSION]
# 示例: bash build_paddlepaddle_gpu.sh 3.10
# =============================================================================

set -e  # 遇到错误立即退出

# ── 参数配置 ──────────────────────────────────────────────────────────────────
PY_VERSION="${1:-3.10}"          # Python 版本，默认 3.10
BUILD_DIR="/paddle/build"
DIST_DIR="${BUILD_DIR}/python/dist"
JOBS=$(nproc)

# ── 颜色输出 ──────────────────────────────────────────────────────────────────
GREEN='\033[0;32m'; YELLOW='\033[1;33m'; RED='\033[0;31m'; NC='\033[0m'
info()  { echo -e "${GREEN}[INFO]${NC}  $*"; }
warn()  { echo -e "${YELLOW}[WARN]${NC}  $*"; }
error() { echo -e "${RED}[ERROR]${NC} $*"; exit 1; }

# ── 前置检查 ──────────────────────────────────────────────────────────────────
info "Python 版本: ${PY_VERSION}"
info "并行编译核心数: ${JOBS}"

command -v cmake  &>/dev/null || error "未找到 cmake，请先安装"
command -v ninja  &>/dev/null || error "未找到 ninja，请先安装 (apt install ninja-build)"
command -v "pip${PY_VERSION}" &>/dev/null || error "未找到 pip${PY_VERSION}"
nvidia-smi &>/dev/null         || warn  "nvidia-smi 不可用，请确认 GPU 驱动已安装"

[ -d /paddle ] || error "未找到 /paddle 目录，请确认已进入 PaddlePaddle 源码容器"

# ── 创建并进入构建目录 ────────────────────────────────────────────────────────
info "创建构建目录: ${BUILD_DIR}"
mkdir -p "${BUILD_DIR}"
cd "${BUILD_DIR}"

# ── CMake 配置 ────────────────────────────────────────────────────────────────
info "运行 CMake 配置（GPU + 分布式）..."
cmake .. -GNinja \
    -DPY_VERSION="${PY_VERSION}" \
    -DWITH_GPU=ON \
    -DWITH_DISTRIBUTE=ON

# ── 编译 ──────────────────────────────────────────────────────────────────────
info "开始编译，使用 ${JOBS} 个核心..."
ninja -j"${JOBS}"

# ── 查找 whl 包 ───────────────────────────────────────────────────────────────
info "编译完成，查找 .whl 包..."
cd "${DIST_DIR}" || error "找不到 dist 目录: ${DIST_DIR}"

WHL_FILE=$(ls ./*.whl 2>/dev/null | head -n 1)
[ -z "${WHL_FILE}" ] && error "未找到 .whl 文件，编译可能失败"
info "找到安装包: ${WHL_FILE}"

# ── 安装 ──────────────────────────────────────────────────────────────────────
info "使用 pip${PY_VERSION} 安装 ${WHL_FILE} ..."
"pip${PY_VERSION}" install -U "${WHL_FILE}"

# ── 验证安装 ──────────────────────────────────────────────────────────────────
info "验证安装..."
"python${PY_VERSION}" -c "
import paddle
print('PaddlePaddle 版本:', paddle.__version__)
print('GPU 是否可用:      ', paddle.is_compiled_with_cuda())
"

info "✅ PaddlePaddle GPU 版本编译并安装成功！"