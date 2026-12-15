import axiosInstance from '../../../../Core/src/api/axiosInstance';

const BASE_ENDPOINT = '/OperationsAPRCalculation';

function unwrapResponse(response) {
  return response?.value ?? response?.data ?? response?.result ?? response;
}

export const operationsAPRCalculationService = {
  async calculate(payload) {
    const response = await axiosInstance.post(`${BASE_ENDPOINT}/calculate`, payload);
    return unwrapResponse(response);
  },

  async getLatest(agentCustomerId, applicationProductDetailsId) {
    try {
      const response = await axiosInstance.get(
        `${BASE_ENDPOINT}/by-customer/${encodeURIComponent(agentCustomerId)}`,
        { params: { applicationProductDetailsId } },
      );
      return unwrapResponse(response);
    } catch (error) {
      if (error?.response?.status === 404) return null;
      throw error;
    }
  },

  async getById(operationsAPRCalculationId) {
    const response = await axiosInstance.get(
      `${BASE_ENDPOINT}/${encodeURIComponent(operationsAPRCalculationId)}`,
    );
    return unwrapResponse(response);
  },

};

export default operationsAPRCalculationService;
