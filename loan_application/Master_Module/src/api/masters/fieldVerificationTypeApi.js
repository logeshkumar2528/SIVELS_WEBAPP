import axiosInstance from '../axiosInstance';

const BASE_ENDPOINT = '/FieldVerificationTypeMaster';

export const getFieldVerificationTypes = async () => {
  const response = await axiosInstance.get(BASE_ENDPOINT);
  return response.data;
};

export const getFieldVerificationTypeById = async (id) => {
  const response = await axiosInstance.get(`${BASE_ENDPOINT}/${id}`);
  return response.data;
};

export const createFieldVerificationType = async (data) => {
  const response = await axiosInstance.post(BASE_ENDPOINT, data);
  return response.data;
};

export const updateFieldVerificationType = async (id, data) => {
  const response = await axiosInstance.put(`${BASE_ENDPOINT}/${id}`, data);
  return response.data;
};

export const deleteFieldVerificationType = async (id) => {
  const response = await axiosInstance.delete(`${BASE_ENDPOINT}/${id}`);
  return response.data;
};
